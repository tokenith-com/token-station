package server

import (
	"context"
	"time"
)

// Capacity and metering can both block. Do not start another invocation if
// either the caller or the dispatch lease expired during those checks.
func prepareRoutedAttempt(ctx context.Context, store Store, requestID string, number int, route RouteSelection, at time.Time) (RouteSelection, error) {
	if err := routedDispatchError(ctx); err != nil {
		return route, err
	}
	if recorder, ok := store.(interface {
		PrepareMeteringAttempt(string, int, RouteSelection, time.Time) (RouteSelection, error)
	}); ok {
		prepared, err := recorder.PrepareMeteringAttempt(requestID, number, route, at)
		if err != nil {
			return route, err
		}
		return prepared, routedDispatchError(ctx)
	}
	return route, nil
}

func uninvokedRouteAttempt(route RouteSelection, err error) RouteAttempt {
	status, code := statusAndCode(err)
	return RouteAttempt{
		Selection:      route,
		Status:         status,
		UpstreamStatus: AsHTTPError(err).upstreamStatusOrZero(),
		ErrorCode:      code,
		Error:          errorMessage(err),
	}
}
