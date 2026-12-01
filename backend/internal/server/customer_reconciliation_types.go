package server

import (
	"time"
	"tokenhub/backend/internal/dbschema"
	"tokenhub/backend/internal/metering"
)

const customerReportTTL = 7 * 24 * time.Hour
const customerReportMaxRows = 100000

type customerReportQuery struct {
	TeamID   string `json:"team_id"`
	From     string `json:"from"`
	To       string `json:"to"`
	Timezone string `json:"timezone"`
	Model    string `json:"model,omitempty"`
	KeyID    string `json:"key_id,omitempty"`
	Locale   string `json:"locale"`
}
type customerReportCustomer struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	ProjectID    string `json:"project_id"`
	ProjectName  string `json:"project_name"`
	MappingError string `json:"mapping_error,omitempty"`
}
type customerReportJob struct {
	ID           string    `json:"id" gorm:"primaryKey"`
	Kind         string    `json:"kind"`
	TeamID       string    `json:"team_id"`
	ProjectID    string    `json:"project_id"`
	OwnerID      string    `json:"owner_id"`
	SnapshotID   string    `json:"snapshot_id,omitempty"`
	Status       string    `json:"status"`
	QueryJSON    string    `json:"-"`
	CustomerJSON string    `json:"-"`
	SummaryJSON  string    `json:"-"`
	Format       string    `json:"format,omitempty"`
	ErrorCode    string    `json:"error_code,omitempty"`
	CreatedAt    time.Time `json:"created_at"`
	UpdatedAt    time.Time `json:"updated_at"`
	ExpiresAt    time.Time `json:"expires_at"`
	LeaseUntil   time.Time `json:"-"`
	LeaseOwner   string    `json:"-"`
	RowCount     int       `json:"row_count"`
	Artifact     []byte    `json:"-"`
}

func (customerReportJob) TableName() string { return "customer_report_jobs" }

type customerReportRow struct {
	SnapshotID string `json:"-" gorm:"primaryKey"`
	Position   int    `json:"-" gorm:"primaryKey"`
	Payload    string `json:"-"`
}

func (customerReportRow) TableName() string { return "customer_report_rows" }

type customerReportDetail struct {
	ID           string          `json:"id"`
	RequestID    string          `json:"request_id"`
	At           time.Time       `json:"at"`
	ProjectName  string          `json:"project_name"`
	KeyID        string          `json:"key_id"`
	KeyName      string          `json:"key_name"`
	Model        string          `json:"model"`
	Modality     string          `json:"modality"`
	Outcome      string          `json:"outcome"`
	LatencyMS    *int64          `json:"latency_ms"`
	Amount       *string         `json:"amount"`
	Debit        *string         `json:"wallet_debit"`
	Currency     string          `json:"currency"`
	State        string          `json:"state"`
	TimeBasis    string          `json:"time_basis"`
	Units        metering.Units  `json:"units"`
	Lines        []metering.Line `json:"lines"`
	PriceVersion string          `json:"price_version"`
}
type customerReportGroup struct {
	Dimension   string `json:"dimension"`
	Value       string `json:"value"`
	Currency    string `json:"currency"`
	Requests    int    `json:"requests"`
	KnownAmount string `json:"known_amount"`
	Unknown     int    `json:"unknown"`
}
type customerReportSummary struct {
	Requests       int                   `json:"requests"`
	Success        int                   `json:"success"`
	Failed         int                   `json:"failed"`
	UnknownOutcome int                   `json:"unknown_outcome"`
	UnknownAmount  int                   `json:"unknown_amount"`
	Incomplete     int                   `json:"incomplete"`
	KnownAmount    string                `json:"known_amount"`
	WalletDebit    string                `json:"wallet_debit"`
	UnknownDebit   int                   `json:"unknown_debit"`
	Groups         []customerReportGroup `json:"groups"`
	Partial        bool                  `json:"partial"`
}

func customerReportMigration() dbschema.Migration {
	return dbschema.Migration{Version: 27, Name: "add-customer-reconciliation-reports", ChecksumOverride: "tokenstation-customer-reports-v1", StatementBudget: 6, Statements: []string{
		`CREATE TABLE IF NOT EXISTS customer_report_jobs (id text PRIMARY KEY, kind text NOT NULL, team_id text NOT NULL, project_id text NOT NULL, owner_id text NOT NULL, snapshot_id text NOT NULL DEFAULT '', status text NOT NULL, query_json text NOT NULL, customer_json text NOT NULL, summary_json text NOT NULL DEFAULT '', format text NOT NULL DEFAULT '', error_code text NOT NULL DEFAULT '', created_at timestamp NOT NULL, updated_at timestamp NOT NULL, expires_at timestamp NOT NULL, lease_until timestamp NOT NULL, lease_owner text NOT NULL DEFAULT '', row_count bigint NOT NULL DEFAULT 0, artifact bytea)`,
		`CREATE INDEX IF NOT EXISTS idx_customer_report_jobs_scope ON customer_report_jobs (team_id, created_at, id)`,
		`CREATE INDEX IF NOT EXISTS idx_customer_report_jobs_work ON customer_report_jobs (status, lease_until)`,
		`CREATE TABLE IF NOT EXISTS customer_report_rows (snapshot_id text NOT NULL, position bigint NOT NULL, payload text NOT NULL, PRIMARY KEY (snapshot_id, position))`,
	}}
}
