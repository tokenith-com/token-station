package server

import (
	"net/http"
	"strconv"
	"strings"
	"time"
)

const (
	defaultRequestLogPageSize = 20
	maxRequestLogPageSize     = 100
)

func (s *Server) handleAdminRequestLogs(w http.ResponseWriter, r *http.Request) {
	user, ok := s.requireAdmin(w, r, "audit", r.Method)
	if !ok {
		return
	}
	query, err := s.requestLogQueryForUser(user, r)
	if err != nil {
		writeError(w, r, err)
		return
	}
	page, err := s.store.QueryRequestLogs(query)
	if err != nil {
		writeError(w, r, err)
		return
	}
	s.attachRequestLogAccounts(page.Data, &page.Accounts)
	if !s.canViewGlobalOperations(user) {
		for index := range page.Data {
			page.Data[index].ProviderCostUSD = 0
		}
	}
	writeJSON(w, http.StatusOK, page)
}

func (s *Server) requestLogQueryForUser(user AdminUser, r *http.Request) (RequestLogQuery, error) {
	page, err := positiveRequestLogQueryInt(r.URL.Query().Get("page"), 1)
	if err != nil {
		return RequestLogQuery{}, err
	}
	pageSize, err := positiveRequestLogQueryInt(r.URL.Query().Get("page_size"), defaultRequestLogPageSize)
	if err != nil {
		return RequestLogQuery{}, err
	}
	if pageSize > maxRequestLogPageSize {
		pageSize = maxRequestLogPageSize
	}
	if page-1 > int(^uint(0)>>1)/pageSize {
		return RequestLogQuery{}, NewHTTPError(http.StatusBadRequest, "invalid_request", "page offset is too large")
	}
	since, err := parseRequestLogQueryTime("since", r.URL.Query().Get("since"))
	if err != nil {
		return RequestLogQuery{}, err
	}
	until, err := parseRequestLogQueryTime("until", r.URL.Query().Get("until"))
	if err != nil {
		return RequestLogQuery{}, err
	}
	if selectedRange := strings.TrimSpace(r.URL.Query().Get("range")); selectedRange != "" {
		if selectedRange != "today" || r.URL.Query().Has("since") || r.URL.Query().Has("until") {
			return RequestLogQuery{}, NewHTTPError(http.StatusBadRequest, "invalid_request", "range must be today and cannot be combined with since or until")
		}
		since, until, err = s.dashboardTodayRange(time.Now())
		if err != nil {
			return RequestLogQuery{}, err
		}
	}
	if !since.IsZero() && !until.IsZero() && since.After(until) {
		return RequestLogQuery{}, NewHTTPError(http.StatusBadRequest, "invalid_request", "since must be before or equal to until")
	}
	query := RequestLogQuery{
		Page:      page,
		PageSize:  pageSize,
		Status:    strings.ToLower(strings.TrimSpace(r.URL.Query().Get("status"))),
		Keyword:   strings.TrimSpace(r.URL.Query().Get("q")),
		ModelName: strings.TrimSpace(r.URL.Query().Get("model")),
		Since:     since,
		Until:     until,
		Global:    s.canViewGlobalOperations(user),
	}
	if query.Status == "" {
		query.Status = "all"
	}
	if query.Status != "all" && query.Status != "ok" && query.Status != "error" {
		return RequestLogQuery{}, NewHTTPError(http.StatusBadRequest, "invalid_request", "status must be all, ok, or error")
	}
	if rawAccount := strings.TrimSpace(r.URL.Query().Get("account_user_id")); rawAccount != "" {
		userID := rawAccount
		for _, candidate := range s.store.ListAdminUsers() {
			if candidate.ID == rawAccount || candidate.Username == rawAccount || candidate.Email == rawAccount {
				userID = candidate.ID
				break
			}
		}
		query.AccountUserIDs = []string{userID}
	}
	apiKeyID := strings.TrimSpace(r.URL.Query().Get("api_key_id"))
	if apiKeyID != "" {
		key, err := s.findAPIKey(apiKeyID)
		if err != nil {
			return RequestLogQuery{}, err
		}
		if !s.canAccessAPIKey(user, key) {
			return RequestLogQuery{}, NewHTTPError(http.StatusForbidden, "api_key_forbidden", "API key is not available for this user")
		}
		query.Global = false
		query.ProjectIDs = nil
		query.APIKeyIDs = []string{apiKeyID}
		return query, nil
	}
	if query.Global {
		return query, nil
	}
	if normalizeAdminRole(user.Role) == "team_leader" {
		query.ProjectIDs = trueMapKeys(s.visibleProjectIDSet(user))
	}
	query.APIKeyIDs = trueMapKeys(s.visibleAPIKeyIDSet(user))
	return query, nil
}

func parseRequestLogQueryTime(name, value string) (time.Time, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return time.Time{}, nil
	}
	parsed, err := time.Parse(time.RFC3339Nano, value)
	if err != nil {
		return time.Time{}, NewHTTPError(http.StatusBadRequest, "invalid_request", name+" must be an RFC3339 timestamp")
	}
	return parsed.UTC(), nil
}

// attachRequestLogAccounts resolves the billing account label for each row.
// Members cannot read the user directory, so the labels travel with the page.
func (s *Server) attachRequestLogAccounts(logs []RequestLog, accounts *map[string]string) {
	labels := make(map[string]string, len(logs))
	for index := range logs {
		if logs[index].RequestID == "" {
			continue
		}
		labels[logs[index].RequestID] = s.accountDisplayName(logs[index])
	}
	*accounts = labels
}

func positiveRequestLogQueryInt(value string, fallback int) (int, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return fallback, nil
	}
	parsed, err := strconv.Atoi(value)
	if err != nil || parsed < 1 {
		return 0, NewHTTPError(http.StatusBadRequest, "invalid_request", "page and page_size must be positive integers")
	}
	return parsed, nil
}

func trueMapKeys(values map[string]bool) []string {
	keys := make([]string, 0, len(values))
	for key, include := range values {
		if include {
			keys = append(keys, key)
		}
	}
	return keys
}
