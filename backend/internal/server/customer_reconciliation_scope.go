package server

import (
	"net/http"
	"strings"
	"time"
)

func (s *Server) customerReportActor(w http.ResponseWriter, r *http.Request) (AdminUser, bool) {
	user, ok := s.authorizeAdminUser(w, r)
	if !ok {
		return user, false
	}
	role := normalizeAdminRole(user.Role)
	if role != "admin" {
		writeError(w, r, NewHTTPError(403, "customer_report_forbidden", "Customer reports require a platform administrator"))
		return user, false
	}
	return user, true
}
func (s *Server) customerReportCustomers(user AdminUser) []customerReportCustomer {
	result := []customerReportCustomer{}
	projects := s.store.ListProjects()
	for _, team := range s.store.ListResources("teams") {
		if normalizeAdminRole(user.Role) != "admin" && team.ID != user.TeamID {
			continue
		}
		if team.Status != StatusActive {
			continue
		}
		customer := customerReportCustomer{ID: team.ID, Name: team.Name}
		count := 0
		for _, project := range projects {
			linked := project.TeamID == team.ID
			for _, link := range project.Teams {
				if link.TeamID == team.ID {
					linked = true
				}
			}
			if !linked {
				continue
			}
			count++
			customer.ProjectID = project.ID
			customer.ProjectName = project.Name
			if project.TeamID != team.ID || len(project.Teams) > 1 {
				customer.MappingError = "shared_project"
			}
			if normalizeAdminRole(user.Role) != "admin" && !s.canManageProject(user, project) {
				customer.MappingError = "project_access_denied"
			}
		}
		if count != 1 {
			customer.MappingError = "customer_project_mapping_invalid"
		}
		result = append(result, customer)
	}
	return result
}
func (s *Server) customerReportScope(user AdminUser, teamID string) (customerReportCustomer, error) {
	for _, customer := range s.customerReportCustomers(user) {
		if customer.ID == teamID {
			if customer.MappingError != "" {
				return customer, NewHTTPError(409, customer.MappingError, "Customer must have exactly one exclusively assigned manageable project")
			}
			return customer, nil
		}
	}
	return customerReportCustomer{}, NewHTTPError(404, "customer_report_not_found", "Customer report scope not found")
}
func (q *customerReportQuery) validate() error {
	q.TeamID = strings.TrimSpace(q.TeamID)
	q.Model = strings.TrimSpace(q.Model)
	q.KeyID = strings.TrimSpace(q.KeyID)
	if len(q.TeamID) > 256 || len(q.Model) > 256 || len(q.KeyID) > 256 || q.TeamID == "" {
		return NewHTTPError(400, "invalid_customer_report_query", "Invalid report scope")
	}
	if q.Locale == "" {
		q.Locale = "zh-CN"
	}
	if q.Locale != "zh-CN" && q.Locale != "en" && q.Locale != "ja" {
		return NewHTTPError(400, "invalid_customer_report_locale", "Unsupported export locale")
	}
	window := statementQuery{Side: "tenant", Customer: q.TeamID, ProjectIDs: []string{"validated"}, From: q.From, To: q.To, Timezone: q.Timezone}
	_, _, err := window.window()
	q.Timezone = window.Timezone
	return err
}
func (q customerReportQuery) window() (time.Time, time.Time) {
	location, _ := time.LoadLocation(q.Timezone)
	from, _ := time.ParseInLocation("2006-01-02", q.From, location)
	to, _ := time.ParseInLocation("2006-01-02", q.To, location)
	return from.UTC(), to.UTC()
}
