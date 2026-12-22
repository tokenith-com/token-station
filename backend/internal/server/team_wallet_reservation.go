package server

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"math/big"
	"strconv"
	"strings"
	"time"

	"gorm.io/gorm"
)

// TPM's default output reservation is an estimate, not a generation cap. Use
// the catalog limit for wallet holds only, without changing quotas or output.
func teamWalletReservation(ctx context.Context, model Model, tokens int64, at time.Time) (int64, error) {
	unavailable := NewHTTPError(409, "team_wallet_reservation_unavailable", "Call cost cannot be estimated for a team wallet reservation")
	if tokens <= 0 {
		return 0, unavailable
	}
	if budget, ok := ctx.Value(textBudgetKey{}).(textBudget); ok && budget.requestedOutput <= 0 {
		limit, err := strconv.ParseInt(strings.TrimSpace(model.Metadata["max_output_tokens"]), 10, 64)
		if err == nil && limit > defaultOutputTokenReservation && (model.ContextWindow <= 0 || limit <= model.ContextWindow) {
			tokens = saturatingAddNonNegative(tokens, limit-defaultOutputTokenReservation)
		}
	}
	model = modelPriceAt(model, at)
	// Only a combined estimate is available. Any input token can be a cache write.
	input := max(model.InputPriceUSDPer1M, effectiveCacheReadPriceUSDPer1M(model), effectiveCacheWritePriceUSDPer1M(model), effectiveCacheWrite5mPriceUSDPer1M(model), effectiveCacheWrite1hPriceUSDPer1M(model))
	price := new(big.Rat)
	for _, unit := range []float64{input, model.OutputPriceUSDPer1M} {
		if unit < 0 || math.IsNaN(unit) || math.IsInf(unit, 0) {
			return 0, unavailable
		}
		rate, ok := new(big.Rat).SetString(strconv.FormatFloat(unit, 'g', -1, 64))
		if !ok {
			return 0, unavailable
		}
		price.Add(price, rate)
	}
	// USD per million tokens is numerically micros per token. Round the exact
	// product up once, rather than rounding to six decimals before conversion.
	price.Mul(price, big.NewRat(tokens, 1))
	micros, rem := new(big.Int), new(big.Int)
	micros.QuoRem(price.Num(), price.Denom(), rem)
	if rem.Sign() > 0 {
		micros.Add(micros, big.NewInt(1))
	}
	if micros.Sign() <= 0 || !micros.IsInt64() {
		return 0, unavailable
	}
	return micros.Int64(), nil
}

func teamWalletCharge(usage Usage) (int64, error) {
	return ConvertUSDToMicros(fmt.Sprintf("%.6f", math.Max(usage.CostUSD, 0)), false)
}

func checkedTeamWalletCharge(usage Usage, reserved int64) (int64, error) {
	charge, err := teamWalletCharge(usage)
	if err != nil {
		return 0, errTeamWalletSettlementInvalid
	}
	if charge > reserved {
		return 0, errTeamWalletSettlementExceeded
	}
	return charge, nil
}

// A rejected settlement is not paid usage. Keep the reconciliation evidence
// apart from usage reports, in the same transaction as the release and 409.
func recordTeamWalletMismatch(tx *gorm.DB, reservation teamWalletCall, usage Usage, code string, now time.Time) error {
	result := tx.Model(&teamWalletCall{}).Where("request_id = ? AND status = ?", reservation.RequestID, teamWalletCallReleased).Update("status", teamWalletCallFailed)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return errTeamWalletSettlementInvalid
	}
	fields := map[string]int64{
		"reserved_micros": reservation.ReservedMicros,
		"input_tokens":    usage.PromptTokens, "output_tokens": usage.CompletionTokens,
		"cached_input_tokens": usage.CachedInputTokens, "cache_write_tokens": usage.CacheWriteInputTokens,
		"total_tokens": usage.TotalTokens,
	}
	if charge, err := teamWalletCharge(usage); err == nil {
		fields["charge_micros"] = charge
		fields["shortfall_micros"] = max(charge-reservation.ReservedMicros, 0)
	}
	snapshot, err := json.Marshal(fields)
	if err != nil {
		return err
	}
	if err := tx.Create(&AuditEvent{ID: NewID("audit"), CorrelationID: reservation.RequestID, Action: "team_wallet.settlement_failed", ResourceType: "team_wallet", ResourceID: reservation.TeamID, Status: "failed", Message: code, AfterSnapshot: string(snapshot), CreatedAt: now}).Error; err != nil {
		return err
	}
	return tx.Create(&AlertEvent{ID: NewID("alert"), ScopeType: "team_wallet", ScopeID: reservation.TeamID, ResourceID: reservation.RequestID, Severity: "critical", Code: code, Message: "Team wallet settlement failed. Review the request before reconciliation; no charge was applied.", CreatedAt: now}).Error
}
