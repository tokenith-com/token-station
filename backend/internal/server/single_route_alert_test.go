package server

import (
	"sync"
	"testing"
	"time"
)

func TestSingleRouteFailureAlertRequiresConsecutiveFailuresAndDeduplicates(t *testing.T) {
	store := newTestMemoryStore(t)
	provider := store.AddProvider(Provider{
		ID: "prv_single_route_alert", Name: "Single route alert provider",
		Type: ProviderOpenAICompatible, Status: StatusActive, Healthy: true,
	})
	store.AddModel(Model{Name: "single-route-alert-model", Modality: "chat", Status: StatusActive})
	store.AddRoute(ModelRoute{
		ID: "route_single_route_alert", ModelName: "single-route-alert-model", ProviderID: provider.ID,
		ProviderModel: "upstream-model", Status: StatusActive, Priority: 1, Weight: 100,
	})

	now := time.Now().UTC().Truncate(time.Millisecond)
	for index := 0; index < singleRouteFailureAlertThreshold; index++ {
		if err := store.db.Create(&RequestLog{
			ID:         NewID("log"),
			RequestID:  NewID("req"),
			ModelName:  "single-route-alert-model",
			StatusCode: 503,
			ErrorCode:  "provider_upstream_unavailable",
			CreatedAt:  now.Add(time.Duration(index) * time.Second),
		}).Error; err != nil {
			t.Fatal(err)
		}
		store.RecordSingleRouteFailureAlert(CallContext{Model: Model{Name: "single-route-alert-model"}}, 503, "provider_upstream_unavailable", now.Add(time.Duration(index)*time.Second))
		want := 0
		if index == singleRouteFailureAlertThreshold-1 {
			want = 1
		}
		if got := len(store.ListAlerts()); got != want {
			t.Fatalf("after failure %d, alerts=%d want=%d", index+1, got, want)
		}
	}

	store.RecordSingleRouteFailureAlert(CallContext{Model: Model{Name: "single-route-alert-model"}}, 503, "provider_upstream_unavailable", now.Add(4*time.Second))
	alerts := store.ListAlerts()
	if len(alerts) != 1 || alerts[0].Code != singleRouteFailureAlertCode || alerts[0].ScopeID != "single-route-alert-model" {
		t.Fatalf("unexpected single-route alert: %+v", alerts)
	}
}

func TestSingleRouteFailureAlertRequiresOneActiveLine(t *testing.T) {
	store := newTestMemoryStore(t)
	store.AddModel(Model{Name: "multi-route-alert-model", Modality: "chat", Status: StatusActive})
	for index, id := range []string{"primary", "backup"} {
		provider := store.AddProvider(Provider{
			ID: id, Name: id, Type: ProviderOpenAICompatible, Status: StatusActive, Healthy: true,
		})
		store.AddRoute(ModelRoute{
			ID: "route_multi_route_alert_" + string(rune('a'+index)), ModelName: "multi-route-alert-model",
			ProviderID: provider.ID, ProviderModel: "upstream-model", Status: StatusActive,
			Priority: index + 1, Weight: 100,
		})
	}
	now := time.Now().UTC().Truncate(time.Millisecond)
	for index := 0; index < singleRouteFailureAlertThreshold; index++ {
		if err := store.db.Create(&RequestLog{
			ID:         NewID("log"),
			RequestID:  NewID("req"),
			ModelName:  "multi-route-alert-model",
			StatusCode: 503,
			ErrorCode:  "provider_upstream_unavailable",
			CreatedAt:  now.Add(time.Duration(index) * time.Second),
		}).Error; err != nil {
			t.Fatal(err)
		}
	}
	store.RecordSingleRouteFailureAlert(CallContext{Model: Model{Name: "multi-route-alert-model"}}, 503, "provider_upstream_unavailable", now.Add(3*time.Second))
	if alerts := store.ListAlerts(); len(alerts) != 0 {
		t.Fatalf("multi-route model should not raise a single-line alert: %+v", alerts)
	}
}

func TestSingleRouteAlertUsesConfiguredTargets(t *testing.T) {
	for _, tc := range []struct {
		name      string
		wantLines int
	}{
		{"duplicate routes", 1},
		{"different upstream models", 2},
		{"one of two groups", 1},
		{"both groups", 2},
		{"explicit and implicit duplicate", 1},
		{"disabled backup", 1},
		{"temporary outage", 2},
		{"required group missing", 0},
		{"optional group missing", 1},
		{"wrong resource owner", 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := newTestMemoryStore(t)
			model := store.AddModel(Model{Name: "alert-model", Modality: "chat", Status: StatusActive})
			provider := Provider{ID: "provider", Type: ProviderOpenAICompatible, Status: StatusActive, Healthy: true}
			if tc.name == "required group missing" {
				provider.Options = map[string]string{providerRouteRequiresResourceOption: "true"}
			}
			if err := store.db.Create(&provider).Error; err != nil {
				t.Fatal(err)
			}
			first := ModelRoute{ID: "first", ModelName: model.Name, ProviderID: provider.ID, ProviderModel: "upstream", Status: StatusActive}
			second := first
			second.ID = "second"
			var routes []ModelRoute
			switch tc.name {
			case "duplicate routes", "different upstream models":
				if tc.name == "different upstream models" {
					second.ProviderModel = "other"
				}
				routes = append(routes, second)
			default:
				blue := ProviderResource{ID: "blue", ProviderID: provider.ID, Group: "blue", Status: StatusActive, Healthy: true}
				green := ProviderResource{ID: "green", ProviderID: provider.ID, Group: "green", Status: StatusActive, Healthy: true}
				switch tc.name {
				case "one of two groups":
					first.ResourceGroup = " blue "
				case "explicit and implicit duplicate":
					first.ResourceGroup, second.ProviderResourceID = "blue", blue.ID
					routes = append(routes, second)
				case "disabled backup":
					green.Status = StatusDisabled
				case "temporary outage":
					green.Healthy = false
				case "required group missing", "optional group missing":
					first.ResourceGroup = "orange"
				case "wrong resource owner":
					first.ProviderResourceID, blue.ProviderID = blue.ID, "different-provider"
				}
				if err := store.db.Create(&[]ProviderResource{blue, green}).Error; err != nil {
					t.Fatal(err)
				}
			}
			routes = append(routes, first)
			if err := store.db.Create(&routes).Error; err != nil {
				t.Fatal(err)
			}
			now := time.Now().UTC()
			for i := range singleRouteFailureAlertThreshold {
				if err := store.db.Create(&RequestLog{ID: NewID("log"), RequestID: NewID("req"), ModelName: model.Name, StatusCode: 503, ErrorCode: "provider_upstream_unavailable", CreatedAt: now.Add(-time.Duration(i) * time.Second)}).Error; err != nil {
					t.Fatal(err)
				}
			}
			var wg sync.WaitGroup
			for range 12 {
				wg.Go(func() {
					store.RecordSingleRouteFailureAlert(CallContext{Model: model}, 503, "provider_upstream_unavailable", now)
				})
			}
			wg.Wait()
			lines, err := store.activeModelLineCount(store.db, model.Name)
			if err != nil || lines != tc.wantLines {
				t.Fatalf("configured lines=%d want=%d error=%v", lines, tc.wantLines, err)
			}
			want := 0
			if tc.wantLines == 1 {
				want = 1
			}
			if got := len(store.ListAlerts()); got != want {
				t.Fatalf("alerts=%d want=%d", got, want)
			}
		})
	}
}
