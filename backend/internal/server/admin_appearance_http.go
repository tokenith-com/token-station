package server

import (
	"net/http"
	"strings"
)

// Mirrors the console's appearance catalogue. Keeping the list here means an
// unknown preset or width is rejected instead of being stored and then applied
// as an arbitrary attribute value in the browser.
var adminAppearancePresets = map[string]bool{
	"": true, "violet": true, "ocean-breeze": true, "lavender-dream": true,
	"rose-garden": true, "lake-view": true, "forest-whisper": true,
	"sunset-glow": true, "underground": true, "anthropic": true, "simple-large": true,
}

var adminAppearanceThemes = map[string]bool{"": true, "light": true, "dark": true, "system": true}

var adminAppearanceContentWidths = map[string]bool{"": true, "compact": true, "standard": true, "full": true}

func validateAdminAppearance(appearance Appearance) (Appearance, error) {
	appearance.Theme = strings.ToLower(strings.TrimSpace(appearance.Theme))
	appearance.Preset = strings.ToLower(strings.TrimSpace(appearance.Preset))
	appearance.ContentWidth = strings.ToLower(strings.TrimSpace(appearance.ContentWidth))
	switch {
	case !adminAppearanceThemes[appearance.Theme]:
		return Appearance{}, NewHTTPError(http.StatusBadRequest, "invalid_appearance_theme", "theme must be light, dark, system or empty")
	case !adminAppearancePresets[appearance.Preset]:
		return Appearance{}, NewHTTPError(http.StatusBadRequest, "invalid_appearance_preset", "preset is not a supported color preset")
	case !adminAppearanceContentWidths[appearance.ContentWidth]:
		return Appearance{}, NewHTTPError(http.StatusBadRequest, "invalid_appearance_content_width", "content_width must be compact, standard, full or empty")
	}
	return appearance, nil
}

func (s *Server) handleAdminAppearanceGet(w http.ResponseWriter, r *http.Request) {
	user, ok := s.authorizeAdminUser(w, r)
	if !ok {
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"appearance": user.Appearance})
}

// A user may only ever change their own appearance. The handler takes no target
// id, so there is no path from here to another account's preferences.
func (s *Server) handleAdminAppearancePut(w http.ResponseWriter, r *http.Request) {
	user, ok := s.authorizeAdminUser(w, r)
	if !ok {
		return
	}
	var req struct {
		Theme        string `json:"theme"`
		Preset       string `json:"preset"`
		ContentWidth string `json:"content_width"`
	}
	if err := s.decodeJSON(w, r, &req); err != nil {
		writeError(w, r, err)
		return
	}
	appearance, err := validateAdminAppearance(Appearance{Theme: req.Theme, Preset: req.Preset, ContentWidth: req.ContentWidth})
	if err != nil {
		writeError(w, r, err)
		return
	}
	updated, err := s.store.SaveAdminUserAppearance(user.ID, appearance)
	if err != nil {
		writeError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"appearance": updated.Appearance})
}
