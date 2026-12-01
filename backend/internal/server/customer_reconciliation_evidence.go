package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"gorm.io/gorm"
	"math/big"
	"strconv"
	"time"
)

func reportJSON(value any) string { encoded, _ := json.Marshal(value); return string(encoded) }
func reportMoney(value int64) string {
	return new(big.Rat).SetFrac(big.NewInt(value), big.NewInt(walletMicrosPerUnit)).FloatString(6)
}
func reportAdd(sum *big.Rat, value string) error {
	amount, ok := new(big.Rat).SetString(value)
	if !ok {
		return NewHTTPError(422, "customer_report_invalid_amount", "Historical amount is not a finite decimal")
	}
	if _, exact := amount.FloatPrec(); !exact {
		return NewHTTPError(422, "customer_report_invalid_amount", "Historical amount is not a finite decimal")
	}
	sum.Add(sum, amount)
	return nil
}

func reportDecimal(amount *big.Rat) string {
	precision, _ := amount.FloatPrec()
	return amount.FloatString(max(12, precision))
}

// Every batch is read inside the same database snapshot. Historical prices and
// final wallet effects are independent evidence, never recomputed using live rates.
func (s *GormStore) buildCustomerReport(ctx context.Context, job customerReportJob) error {
	var q customerReportQuery
	if err := json.Unmarshal([]byte(job.QueryJSON), &q); err != nil {
		return err
	}
	var customer customerReportCustomer
	if err := json.Unmarshal([]byte(job.CustomerJSON), &customer); err != nil {
		return err
	}
	from, to := q.window()
	summary := customerReportSummary{Partial: q.Model != "" || q.KeyID != "", Groups: []customerReportGroup{}}
	groups := map[string]*customerReportGroup{}
	groupAmounts := map[string]*big.Rat{}
	sum, debits := new(big.Rat), new(big.Rat)
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("snapshot_id = ?", job.ID).Delete(&customerReportRow{}).Error; err != nil {
			return err
		}
		position := 0
		visit := func(detail customerReportDetail) error {
			if q.Model != "" && detail.Model != q.Model || q.KeyID != "" && detail.KeyID != q.KeyID {
				return nil
			}
			position++
			if position > customerReportMaxRows {
				return NewHTTPError(422, "customer_report_too_large", "Report exceeds 100000 requests; narrow the period or filters")
			}
			summary.Requests++
			switch detail.Outcome {
			case "success":
				summary.Success++
			case "failed":
				summary.Failed++
			default:
				summary.UnknownOutcome++
			}
			if detail.Amount == nil {
				summary.UnknownAmount++
			} else {
				if err := reportAdd(sum, *detail.Amount); err != nil {
					return err
				}
			}
			if detail.Debit == nil {
				summary.UnknownDebit++
			} else {
				if err := reportAdd(debits, *detail.Debit); err != nil {
					return err
				}
			}
			if detail.State != "estimated" {
				summary.Incomplete++
			}
			location, _ := time.LoadLocation(q.Timezone)
			for dimension, value := range map[string]string{"model": detail.Model, "day": detail.At.In(location).Format("2006-01-02"), "key": detail.KeyID} {
				key := dimension + ":" + value
				if groups[key] == nil {
					groups[key] = &customerReportGroup{Dimension: dimension, Value: value, Currency: "USD"}
					groupAmounts[key] = new(big.Rat)
				}
				group := groups[key]
				group.Requests++
				if detail.Amount == nil {
					group.Unknown++
				} else {
					if err := reportAdd(groupAmounts[key], *detail.Amount); err != nil {
						return err
					}
				}
			}
			return tx.Create(&customerReportRow{SnapshotID: job.ID, Position: position, Payload: reportJSON(detail)}).Error
		}
		// Admission ownership is immutable; current project ownership alone cannot
		// authorize a transferred project's historical requests.
		last := ""
		for {
			var seeds []meteringEntry
			query := tx.Where("kind = ? AND created_at >= ? AND created_at < ? AND created_at <= ? AND id > ?", "admission", from, to, job.CreatedAt, last).
				Where(statementJSON(tx, "payload", "team_id")+" = ?", job.TeamID).
				Where(statementJSON(tx, "payload", "project_id")+" = ?", job.ProjectID).Order("id").Limit(200)
			if err := query.Find(&seeds).Error; err != nil {
				return err
			}
			if len(seeds) == 0 {
				break
			}
			for _, seed := range seeds {
				var admission meteringRequestSnapshot
				if err := json.Unmarshal([]byte(seed.Payload), &admission); err != nil {
					return err
				}
				if q.KeyID != "" && admission.APIKeyID != q.KeyID {
					continue
				}
				evidence := statementEvidence{Admission: &admission, At: seed.CreatedAt}
				var settlement meteringEntry
				err := tx.Where("scope = ? AND kind = ? AND created_at <= ?", seed.Scope, "shadow_settlement", job.CreatedAt).First(&settlement).Error
				if err != nil && err != gorm.ErrRecordNotFound {
					return err
				}
				if err == nil {
					if err = json.Unmarshal([]byte(settlement.Payload), &evidence.Settlement); err != nil {
						return err
					}
				}
				out := statementResult{Query: statementQuery{Timezone: q.Timezone}, Rows: []statementRow{}}
				appendTenantStatement(&out, &evidence, admission.ModelName)
				row := out.Rows[0]
				if row.Status == "pending" {
					row.Amount = nil
					row.Lines = nil
				}
				detail := customerReportDetail{ID: row.ID, RequestID: row.RequestID, At: row.At, ProjectName: admission.ProjectName, KeyID: admission.APIKeyID, KeyName: admission.APIKeyName, Model: admission.ModelName, Modality: admission.Price.Modality, Outcome: "unknown", Amount: row.Amount, Currency: row.Currency, State: row.Status, TimeBasis: "request_admission", Units: row.Units, Lines: row.Lines}
				if row.Price != nil {
					detail.PriceVersion = row.Price.Version
					if detail.PriceVersion == "" {
						detail.PriceVersion = row.Price.Source + ":" + row.Price.At.UTC().Format(time.RFC3339Nano)
					}
				}
				if err := enrichCustomerReportRow(tx, &detail, job); err != nil {
					return err
				}
				if err := visit(detail); err != nil {
					return err
				}
			}
			last = seeds[len(seeds)-1].ID
		}
		// Legacy rows are admitted only when a historical team wallet record proves
		// ownership. Missing historical team evidence is not guessed from today's team.
		last = ""
		for {
			var usages []UsageRecord
			query := tx.Where("created_at >= ? AND created_at < ? AND created_at <= ? AND project_id = ? AND id > ?", from, to, job.CreatedAt, job.ProjectID, last).
				Where("NOT EXISTS (SELECT 1 FROM metering_entries WHERE kind = 'admission' AND scope = usage_records.request_id)").
				Where("EXISTS (SELECT 1 FROM team_wallet_calls WHERE team_wallet_calls.request_id = usage_records.request_id AND team_wallet_calls.team_id = ?)", job.TeamID).Order("id").Limit(200)
			if err := query.Find(&usages).Error; err != nil {
				return err
			}
			if len(usages) == 0 {
				break
			}
			for _, usage := range usages {
				detail := customerReportDetail{ID: usage.ID, RequestID: usage.RequestID, At: usage.CreatedAt, ProjectName: "", KeyID: usage.APIKeyID, Model: usage.ModelName, Outcome: "unknown", Currency: "USD", State: "legacy_incomplete", TimeBasis: "legacy_completion"}
				// Retain recorded charge, but do not synthesize historical rate lines.
				amount := strconv.FormatFloat(usage.CostUSD, 'f', -1, 64)
				detail.Amount = &amount
				detail.Units.Input = usage.InputTokens
				detail.Units.Output = usage.OutputTokens
				detail.Units.CacheRead = usage.CachedInputTokens
				if err := enrichCustomerReportRow(tx, &detail, job); err != nil {
					return err
				}
				if err := visit(detail); err != nil {
					return err
				}
			}
			last = usages[len(usages)-1].ID
		}
		summary.KnownAmount = reportDecimal(sum)
		summary.WalletDebit = debits.FloatString(6)
		for key, group := range groups {
			group.KnownAmount = reportDecimal(groupAmounts[key])
			summary.Groups = append(summary.Groups, *group)
		}
		result := tx.Model(&customerReportJob{}).Where("id = ? AND status = ? AND lease_owner = ?", job.ID, "running", job.LeaseOwner).Updates(map[string]any{"summary_json": reportJSON(summary), "row_count": position, "status": "completed", "updated_at": time.Now().UTC()})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return context.Canceled
		}
		return nil
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead})
}
func enrichCustomerReportRow(tx *gorm.DB, row *customerReportDetail, job customerReportJob) error {
	var log RequestLog
	err := tx.Select("request_id", "status_code", "latency_ms").Where("request_id = ? AND created_at <= ?", row.RequestID, job.CreatedAt).First(&log).Error
	if err != nil && err != gorm.ErrRecordNotFound {
		return err
	}
	if err == nil {
		latency := log.LatencyMS
		row.LatencyMS = &latency
		if log.StatusCode >= 200 && log.StatusCode < 300 {
			row.Outcome = "success"
		} else {
			row.Outcome = "failed"
		}
	}
	var wallet teamWalletCall
	err = tx.Where("request_id = ? AND team_id = ?", row.RequestID, job.TeamID).First(&wallet).Error
	if err != nil && err != gorm.ErrRecordNotFound {
		return err
	}
	if err == nil && wallet.SettledAt != nil && !wallet.SettledAt.After(job.CreatedAt) && (wallet.Status == teamWalletCallSettled || wallet.Status == teamWalletCallReleased) {
		debit := reportMoney(wallet.SettledMicros)
		row.Debit = &debit
	}
	return nil
}
