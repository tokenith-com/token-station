package server

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"regexp"

	"github.com/mattn/go-sqlite3"

	"tokenhub/backend/internal/dbschema"
)

const (
	teamWalletReservationIndexName = "idx_team_wallet_calls_reserved"
	teamWalletReservationIndexSQL  = teamWalletReservationIndexName + ` ON team_wallet_calls (team_id) WHERE status = 'reserved'`
)

// Both dialects advance to the same version. PostgreSQL requires a concurrent
// build outside a transaction; the runner holds the migration lock and a dirty
// marker until the index is verified, including on a retry after interruption.
func teamWalletReservationIndexMigration() dbschema.Migration {
	return dbschema.Migration{
		Version: 40, Name: "add-team-wallet-reservation-index", Phase: dbschema.PhaseExpand,
		NonTransactional: true, SafeRetry: true, StatementBudget: 6,
		ChecksumOverride: "tokenhub-schema-team-wallet-reservation-index-v1",
		Go: func(ctx context.Context, db dbschema.MigrationExecer) error {
			return teamWalletReservationIndex(ctx, db, true)
		},
		Postcondition: func(ctx context.Context, db dbschema.MigrationExecer) error {
			return teamWalletReservationIndex(ctx, db, false)
		},
	}
}

func teamWalletReservationIndex(ctx context.Context, db dbschema.MigrationExecer, build bool) error {
	// Never fall back to write-blocking CREATE INDEX on a PostgreSQL probe error.
	var schema string
	if err := db.QueryRowContext(ctx, `SELECT current_schema()`).Scan(&schema); err != nil {
		var sqliteErr sqlite3.Error
		if !errors.As(err, &sqliteErr) || sqliteErr.Code != sqlite3.ErrError {
			return err
		}
		if build {
			_, err := db.ExecContext(ctx, `CREATE INDEX IF NOT EXISTS `+teamWalletReservationIndexSQL)
			return err
		}
		return verifySQLiteTeamWalletReservationIndex(ctx, db)
	}

	// IF NOT EXISTS alone would silently accept an invalid concurrent build or
	// an unrelated index. Only remove an incomplete build of this exact index.
	var matches, usable bool
	err := db.QueryRowContext(ctx, `SELECT t.relname = 'team_wallet_calls' AND am.amname = 'btree'
		AND NOT i.indisunique AND i.indnkeyatts = 1 AND i.indnatts = 1
		AND pg_get_indexdef(i.indexrelid, 1, false) = 'team_id'
		AND COALESCE(pg_get_expr(i.indpred, i.indrelid), '') = $2,
		i.indisvalid AND i.indisready
		FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
		JOIN pg_namespace n ON n.oid = c.relnamespace
		JOIN pg_class t ON t.oid = i.indrelid JOIN pg_am am ON am.oid = c.relam
		WHERE n.nspname = current_schema() AND c.relname = $1`,
		teamWalletReservationIndexName, `(status = 'reserved'::text)`).Scan(&matches, &usable)
	switch {
	case build && errors.Is(err, sql.ErrNoRows):
		// First build, or a retry after the invalid index was dropped.
	case err != nil:
		return err
	case !matches:
		return fmt.Errorf("index %s has an unexpected definition", teamWalletReservationIndexName)
	case usable:
		return nil
	case !build:
		return fmt.Errorf("index %s is not valid and ready", teamWalletReservationIndexName)
	default:
		if _, err := db.ExecContext(ctx, `DROP INDEX CONCURRENTLY IF EXISTS `+teamWalletReservationIndexName); err != nil {
			return err
		}
	}
	_, err = db.ExecContext(ctx, `CREATE INDEX CONCURRENTLY IF NOT EXISTS `+teamWalletReservationIndexSQL)
	return err
}

// SQLite's catalog omits IF NOT EXISTS. Match the key and entire predicate,
// keeping the string literal case-sensitive even though identifiers are not.
var sqliteTeamWalletReservationIndex = regexp.MustCompile(`(?i)^CREATE\s+INDEX\s+"?idx_team_wallet_calls_reserved"?\s+ON\s+"?team_wallet_calls"?\s*\(\s*"?team_id"?\s*\)\s*WHERE\s*\(?\s*"?status"?\s*=\s*(?-i:'reserved')\s*\)?\s*$`)

func verifySQLiteTeamWalletReservationIndex(ctx context.Context, db dbschema.MigrationExecer) error {
	var definition string
	if err := db.QueryRowContext(ctx, `SELECT sql FROM sqlite_master
		WHERE type = 'index' AND name = ? AND tbl_name = 'team_wallet_calls'`, teamWalletReservationIndexName).Scan(&definition); err != nil {
		return err
	}
	if !sqliteTeamWalletReservationIndex.MatchString(definition) {
		return fmt.Errorf("index %s has an unexpected definition", teamWalletReservationIndexName)
	}
	return nil
}
