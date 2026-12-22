package server

import (
	"context"
	"net/http"
	"time"
)

type providerBackoffKey struct{}

func withProviderBackoff(ctx context.Context, err error) context.Context {
	if providerErrorDisposition(err) == ProviderErrorTransientSame && AsHTTPError(err).UpstreamStatus == http.StatusServiceUnavailable {
		if delay := providerErrorRetryAfter(err); delay > 0 {
			return context.WithValue(ctx, providerBackoffKey{}, delay)
		}
	}
	return ctx
}

// Honor a 503 retry hint only once the configured breaker trips. Do not
// stall a live request or let a provider exceed the operator's cooldown cap.
func (s *GormStore) failureCooldown(ctx context.Context, failures int) time.Duration {
	window := s.cooldownWindow(failures)
	if ctx == nil || window <= 0 {
		return window
	}
	hint, _ := ctx.Value(providerBackoffKey{}).(time.Duration)
	return max(window, min(hint, s.cooldownMax))
}
