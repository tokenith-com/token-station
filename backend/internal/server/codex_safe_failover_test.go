package server

import (
	"context"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
)

func TestCodexUpstreamUnavailableFailoverDispositions(t *testing.T) {
	upstream := classifyCodexHTTPError(http.StatusServiceUnavailable, nil, []byte(`{"error":{"code":"server_error"}}`))
	if AsHTTPError(upstream).Code != "codex_upstream_unavailable" || providerErrorDisposition(upstream) != ProviderErrorTransientSame || !shouldFailoverRoutedError(upstream, false) {
		t.Fatalf("pre-commit Codex failure is not failoverable: %v/%s", upstream, providerErrorDisposition(upstream))
	}
	if shouldFailoverRoutedError(classifyStreamError(context.Background(), upstream, true), false) {
		t.Fatal("committed Codex stream must not fail over")
	}
	if shouldFailoverRoutedError(invalidGeneration("malformed Codex response"), false) {
		t.Fatal("unknown Codex outcome must not fail over")
	}
}

func TestCallerCancellationStopsTypedCodexFailover(t *testing.T) {
	caller, cancel := context.WithCancel(context.Background())
	defer cancel()
	calls := 0
	_, _, _, attempts, err := executeRoutedWithStore(caller, NewMemoryStore(), RoutedCall{
		Routes: []RouteSelection{{}, {}},
	}, false, func(context.Context, RouteSelection, bool, int) (struct{}, Usage, error) {
		calls++
		cancel()
		return struct{}{}, Usage{}, classifyCodexHTTPError(http.StatusServiceUnavailable, nil, []byte(`{"error":{"code":"server_error"}}`))
	})
	if calls != 1 || len(attempts) != 1 || AsHTTPError(err).Code != "codex_upstream_unavailable" {
		t.Fatalf("caller cancellation replayed typed Codex failure: calls=%d attempts=%+v err=%v", calls, attempts, err)
	}
}

func TestCodexCompatibilityStreamFailsOverBeforeFirstByte(t *testing.T) {
	store := newTestMemoryStore(t)
	project := store.CreateProject(Project{Name: "Codex stream failover", Status: StatusActive})
	_, secret, err := store.CreateAPIKey(project.ID, APIKey{Name: "Codex stream key", Allowed: []string{codexCompatibilityRouteModel}, Status: StatusActive}, "thk_codex_stream_failover")
	if err != nil {
		t.Fatal(err)
	}
	provider := store.AddProvider(Provider{ID: "prv_codex_stream_failover", Name: "Codex stream failover", Type: ProviderOpenAICodex, Status: StatusActive, Healthy: true})
	for _, resource := range []ProviderResource{
		{ID: "rsrc_codex_stream_bad", ProviderID: provider.ID, Name: "Bad", ResourceType: ProviderResourceOpenAISubscription, Status: StatusActive, Healthy: true, Priority: 1, Options: codexCapabilityOptionsForTest(codexCompatibilityRouteModel), Credentials: &ProviderResourceCredentials{AccessToken: "access_stream_bad", AccountID: "account_stream_bad"}},
		{ID: "rsrc_codex_stream_good", ProviderID: provider.ID, Name: "Good", ResourceType: ProviderResourceOpenAISubscription, Status: StatusActive, Healthy: true, Priority: 2, Options: codexCapabilityOptionsForTest(codexCompatibilityRouteModel), Credentials: &ProviderResourceCredentials{AccessToken: "access_stream_good", AccountID: "account_stream_good"}},
	} {
		if _, err := store.AddProviderResource(resource); err != nil {
			t.Fatal(err)
		}
	}
	store.AddModel(Model{Name: codexCompatibilityRouteModel, Modality: "chat", Status: StatusActive})
	store.AddRoute(ModelRoute{ID: "route_codex_stream_failover", ModelName: codexCompatibilityRouteModel, ProviderID: provider.ID, ProviderModel: codexCompatibilityRouteModel, Status: StatusActive, Priority: 1, Weight: 100, Strategy: RouteStrategyPriorityOnly})
	var badCalls, goodCalls atomic.Int32
	server := newManagedTestServerWithConfig(t, store, Config{AdminToken: "dev_admin_token", SecretKey: "codex-stream-failover-secret"})
	mustCodexSubscriptionAdapterForTest(t, server).MaxRequestRetries = 1
	mustCodexSubscriptionAdapterForTest(t, server).Client = &http.Client{Transport: roundTripperFunc(func(request *http.Request) (*http.Response, error) {
		switch request.Header.Get("authorization") {
		case "Bearer access_stream_bad":
			badCalls.Add(1)
			return &http.Response{StatusCode: http.StatusServiceUnavailable, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"error":{"code":"server_error"}}`)), Request: request}, nil
		case "Bearer access_stream_good":
			goodCalls.Add(1)
			return &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": []string{"text/event-stream"}}, Body: io.NopCloser(strings.NewReader(codexCompatibilityRouteSSE(t, "inspect_workspace_file_with_a_long_original_name"))), Request: request}, nil
		default:
			return nil, context.Canceled
		}
	})}

	response := doCodexCompatibilityRouteJSON(t, server.Handler(), "/v1/chat/completions", codexCompatibilityChatPayload(true), secret, "codex-stream-failover-session")
	if response.Code != http.StatusOK || badCalls.Load() < 1 || goodCalls.Load() != 1 || response.Header().Get("x-tokenhub-provider-resource-id") != "rsrc_codex_stream_good" {
		t.Fatalf("Codex pre-commit failover failed: status=%d bad=%d good=%d resource=%q body=%s", response.Code, badCalls.Load(), goodCalls.Load(), response.Header().Get("x-tokenhub-provider-resource-id"), response.Body.String())
	}
	if !strings.Contains(response.Header().Get("x-tokenhub-route-attempts"), "2") {
		t.Fatalf("route attempt header missing fallback: %q", response.Header().Get("x-tokenhub-route-attempts"))
	}
}
