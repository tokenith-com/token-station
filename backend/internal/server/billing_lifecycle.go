package server

import "time"

const pluginBackgroundJobSchedulerInterval = time.Minute

func (s *Server) StartBillingScheduler() {
	s.overviewBackfillStart.Do(func() {
		// Shutdown nils the done channel, so the goroutine has to close the one
		// it captured rather than re-read the field; a restart must not close a
		// channel shutdown already closed or nil.
		done := s.overviewBackfillDone
		ctx := s.overviewBackfillContext
		if done == nil || ctx == nil {
			return
		}
		go func() { defer close(done); s.runOverviewBackfill(ctx) }()
	})
	s.billing.StartScheduler(30 * time.Second)
	s.reconciliation.StartScheduler(30 * time.Second)
	s.credentialRefresh.StartScheduler(providerCredentialRefreshInterval)
	s.payloadRetention.StartScheduler(requestPayloadRetentionInterval)
	if s.providerMonitoring != nil {
		s.providerMonitoring.StartScheduler(providerMonitoringSchedulerInterval)
	}
	if s.providerCatalogSync != nil && s.config.ProviderCatalogSyncIntervalSeconds > 0 {
		s.providerCatalogSync.StartScheduler(time.Duration(s.config.ProviderCatalogSyncIntervalSeconds) * time.Second)
	}
	s.pluginBackgroundRunner.StartScheduler(pluginBackgroundJobSchedulerInterval)
}
