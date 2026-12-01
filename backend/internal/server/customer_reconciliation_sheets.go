package server

import (
	"context"
	"encoding/json"
	"sort"
	"strconv"
	"time"
)

func reportLabel(locale, zh, en, ja string) string {
	if locale == "en" {
		return en
	}
	if locale == "ja" {
		return ja
	}
	return zh
}
func reportOptional(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}
func (s *GormStore) customerReportSheets(ctx context.Context, job customerReportJob, locale string) ([]customerReportSheet, error) {
	label := func(zh, en, ja string) string { return reportLabel(locale, zh, en, ja) }
	var summary customerReportSummary
	var customer customerReportCustomer
	var query customerReportQuery
	if err := json.Unmarshal([]byte(job.SummaryJSON), &summary); err != nil {
		return nil, err
	}
	if err := json.Unmarshal([]byte(job.CustomerJSON), &customer); err != nil {
		return nil, err
	}
	if err := json.Unmarshal([]byte(job.QueryJSON), &query); err != nil {
		return nil, err
	}
	if job.RowCount < 0 || job.RowCount > customerReportMaxRows || summary.Requests != job.RowCount {
		return nil, NewHTTPError(409, "customer_report_incomplete", "Snapshot row count does not match its summary")
	}
	cover := customerReportSheet{Name: label("对账单", "Statement", "照合表"), Rows: [][]string{
		{label("字段", "Field", "項目"), label("内容", "Value", "値")},
		{label("报表编号", "Report ID", "レポート ID"), job.ID}, {label("客户", "Customer", "顧客"), customer.Name}, {"team_id", job.TeamID}, {"project_id", job.ProjectID},
		{label("项目", "Project", "プロジェクト"), customer.ProjectName}, {label("开始日期", "From", "開始日"), query.From}, {label("结束日期（不含）", "To (exclusive)", "終了日（含まない）"), query.To}, {label("时区", "Time zone", "タイムゾーン"), query.Timezone},
		{label("数据截止时间", "Data cutoff", "データ締切"), job.CreatedAt.UTC().Format(time.RFC3339Nano)},
		{label("已知消费金额 USD", "Known consumption USD", "既知消費額 USD"), summary.KnownAmount}, {label("已确认钱包扣费 USD", "Final wallet debit USD", "確定ウォレット引落 USD"), summary.WalletDebit},
		{label("请求数", "Requests", "リクエスト数"), strconv.Itoa(summary.Requests)}, {label("未知金额记录", "Unknown amounts", "金額不明"), strconv.Itoa(summary.UnknownAmount)}, {label("依据不足记录", "Incomplete evidence", "証拠不十分"), strconv.Itoa(summary.Incomplete)},
		{label("局部报表", "Filtered report", "絞り込みレポート"), strconv.FormatBool(summary.Partial)},
		{label("调整与应付款", "Adjustments and payable", "調整と支払額"), label("本期未接入调整来源；不生成应付款结论。", "Adjustment sources are not integrated; no payable conclusion is issued.", "調整情報は未連携です。支払額の確定は行いません。")},
	}}
	groupHeader := []string{label("分组", "Group", "グループ"), label("请求数", "Requests", "リクエスト数"), label("已知金额", "Known amount", "既知金額"), label("未知金额记录", "Unknown amounts", "金額不明"), label("币种", "Currency", "通貨")}
	model := customerReportSheet{Name: label("模型汇总", "Models", "モデル集計"), Rows: [][]string{groupHeader}}
	daily := customerReportSheet{Name: label("每日汇总", "Daily", "日別集計"), Rows: [][]string{groupHeader}}
	keys := customerReportSheet{Name: label("API Key 汇总", "API Keys", "API Key 集計"), Rows: [][]string{groupHeader}}
	sort.Slice(summary.Groups, func(i, j int) bool {
		a, b := summary.Groups[i], summary.Groups[j]
		return a.Dimension+":"+a.Value < b.Dimension+":"+b.Value
	})
	for _, group := range summary.Groups {
		row := []string{group.Value, strconv.Itoa(group.Requests), group.KnownAmount, strconv.Itoa(group.Unknown), group.Currency}
		switch group.Dimension {
		case "model":
			model.Rows = append(model.Rows, row)
		case "day":
			daily.Rows = append(daily.Rows, row)
		case "key":
			keys.Rows = append(keys.Rows, row)
		}
	}
	details := customerReportSheet{Name: label("调用明细", "Requests", "リクエスト明細"), Rows: [][]string{{"record_id", "request_id", "at", "time_basis", "project_name", "api_key_id", "api_key_name", "model", "modality", "outcome", "latency_ms", "currency", "recorded_amount", "wallet_debit", "evidence_status", "input_tokens", "output_tokens", "cache_read_tokens", "price_version"}}}
	lines := customerReportSheet{Name: label("计费明细", "Charge lines", "課金明細"), Rows: [][]string{{"request_id", "model", "kind", "quantity", "unit", "rate", "amount", "currency", "price_version"}}}
	position := 0
	for {
		var batch []customerReportRow
		if err := s.db.WithContext(ctx).Where("snapshot_id = ? AND position > ?", job.ID, position).Order("position").Limit(200).Find(&batch).Error; err != nil {
			return nil, err
		}
		if len(batch) == 0 {
			break
		}
		for _, item := range batch {
			if item.Position != position+1 || item.Position > job.RowCount {
				return nil, NewHTTPError(409, "customer_report_incomplete", "Snapshot detail positions are incomplete")
			}
			position = item.Position
			row, err := reportDecodeDetail(item.Payload)
			if err != nil {
				return nil, err
			}
			latency := ""
			if row.LatencyMS != nil {
				latency = strconv.FormatInt(*row.LatencyMS, 10)
			}
			details.Rows = append(details.Rows, []string{row.ID, row.RequestID, row.At.In(reportLocation(query.Timezone)).Format(time.RFC3339Nano), row.TimeBasis, row.ProjectName, row.KeyID, row.KeyName, row.Model, row.Modality, row.Outcome, latency, row.Currency, reportOptional(row.Amount), reportOptional(row.Debit), row.State, strconv.FormatInt(row.Units.Input, 10), strconv.FormatInt(row.Units.Output, 10), strconv.FormatInt(row.Units.CacheRead, 10), row.PriceVersion})
			for _, line := range row.Lines {
				quantity := line.Quantity
				unit := "token_per_million"
				if quantity == "" {
					quantity = strconv.FormatInt(line.Units, 10)
				}
				if line.Kind == "audio_second" {
					unit = "second"
				}
				if line.Kind == "search_unit" {
					unit = "search_unit"
				}
				lines.Rows = append(lines.Rows, []string{row.RequestID, row.Model, line.Kind, quantity, unit, line.Rate, line.Amount, row.Currency, row.PriceVersion})
			}
		}
	}
	if position != job.RowCount {
		return nil, NewHTTPError(409, "customer_report_incomplete", "Snapshot details are missing")
	}
	notes := customerReportSheet{Name: label("口径说明", "Notes", "集計基準"), Rows: [][]string{
		{label("项目", "Item", "項目"), label("说明", "Description", "説明")},
		{"scope", label("消费对账报表，不是正式结账、发票或收付款确认。", "Consumption extract; not formal closing, invoice, or payment confirmation.", "消費照合資料です。正式締め、請求書、入出金確認ではありません。")},
		{"precision", label("金额以精确十进制文本保留；不使用当前价格重算历史费用。", "Amounts are exact decimal text; current prices never reprice history.", "金額は正確な十進数文字列です。現在価格で過去を再計算しません。")},
		{"unknown", label("空白金额代表未知，不是零；已知金额合计不包含未知项。", "Blank amounts are unknown, not zero; totals exclude unknown amounts.", "空欄金額は不明でありゼロではありません。合計に不明分は含みません。")},
		{"wallet", label("消费与最终钱包扣费分别列示；预占和充值不计作消费。", "Recorded consumption and final wallet debits are separate; reservations and credits are not consumption.", "記録消費と確定引落は別表示です。仮押さえと入金は消費ではありません。")},
		{"history", label("按历史团队归属和请求开始时间归集；旧记录使用完成时间，无法证明客户归属的记录不纳入。", "Uses historical team ownership and admission time; legacy rows use completion time. Unprovable historical ownership is excluded.", "過去のチーム帰属と受付時刻で集計します。旧記録は完了時刻を使用し、帰属を証明できない記録は除外します。")},
		{"units", label("计费项保留原生单位；Token 单价按每百万计算。", "Native units are preserved; token rates are per million tokens.", "課金の元単位を保持し、トークン単価は百万単位です。")},
		{"expiry", label("快照与文件保存七天；过期后需重新生成。", "Snapshots and files expire after seven days; regenerate after expiry.", "スナップショットとファイルは7日後に期限切れとなり、再生成が必要です。")},
	}}
	return []customerReportSheet{cover, model, daily, keys, details, lines, notes}, nil
}
func reportLocation(zone string) *time.Location {
	location, err := time.LoadLocation(zone)
	if err != nil {
		return time.UTC
	}
	return location
}
