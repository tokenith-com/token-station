//go:build integration

package server

import "testing"

func TestPostgresAdminAppearanceUpgrade(t *testing.T) {
	admin, pgURL := openPostgresAdmin(t)
	for _, scenario := range []string{"schema36", "broken37", "repaired37", "fresh"} {
		t.Run(scenario, func(t *testing.T) {
			schema := createPostgresSchema(t, admin, "appearance_upgrade_")
			dsn, err := withSearchPath(pgURL, schema)
			if err != nil {
				t.Fatal(err)
			}
			testAdminAppearanceUpgrade(t, dsn, scenario)
		})
	}
}
