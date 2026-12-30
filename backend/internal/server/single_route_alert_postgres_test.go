//go:build integration

package server

import (
	"sync"
	"testing"
	"time"
)

func TestPostgresSingleRouteAlertDeduplicatesAcrossInstances(t *testing.T) {
	first, second, _ := openSharedPostgresStores(t)
	model := first.AddModel(Model{Name: NewID("alert-model"), Modality: "chat", Status: StatusActive})
	provider := first.AddProvider(Provider{ID: NewID("prv"), Name: model.Name, Type: ProviderMock, Status: StatusActive, Healthy: true})
	t.Cleanup(func() {
		first.db.Where("scope_type = ? AND scope_id = ?", "model", model.Name).Delete(&AlertEvent{})
		first.db.Where("model_name = ?", model.Name).Delete(&RequestLog{})
		_ = first.DeleteProvider(provider.ID)
		_ = first.DeleteModel(model.Name)
	})
	for _, group := range []string{"blue", "green"} {
		if _, err := first.AddProviderResource(ProviderResource{ID: NewID("rsrc"), Name: group, ProviderID: provider.ID, Group: group, ResourceType: "mock", Status: StatusActive, Healthy: true}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := first.CreateRoute(ModelRoute{ID: NewID("route"), ModelName: model.Name, ProviderID: provider.ID, ProviderModel: model.Name, ResourceGroup: "blue", Status: StatusActive}); err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	for index := range singleRouteFailureAlertThreshold {
		if err := first.db.Create(&RequestLog{ID: NewID("log"), RequestID: NewID("req"), ModelName: model.Name, StatusCode: 503, ErrorCode: "provider_upstream_unavailable", CreatedAt: now.Add(-time.Duration(index) * time.Second)}).Error; err != nil {
			t.Fatal(err)
		}
	}
	var wg sync.WaitGroup
	for _, store := range []*GormStore{first, second} {
		wg.Go(func() {
			store.RecordSingleRouteFailureAlert(CallContext{Model: model}, 503, "provider_upstream_unavailable", now)
		})
	}
	wg.Wait()
	var count int64
	if err := first.db.Model(&AlertEvent{}).Where("scope_type = ? AND scope_id = ? AND code = ?", "model", model.Name, singleRouteFailureAlertCode).Count(&count).Error; err != nil || count != 1 {
		t.Fatalf("expected one warning across instances: count=%d err=%v", count, err)
	}
}
