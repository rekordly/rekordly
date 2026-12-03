package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/rekordly/rekordly-api/internal/auth"
	"github.com/rekordly/rekordly-api/internal/config"
	"github.com/rekordly/rekordly-api/internal/database"
)

func main() {
	email := flag.String("email", "", "Admin email address (required)")
	name := flag.String("name", "Platform Admin", "Admin full name")
	password := flag.String("password", "", "Admin password (min 10 characters; or set ADMIN_SEED_PASSWORD env var)")
	role := flag.String("role", "super_admin", "Admin role: super_admin, support, or ops")
	disable := flag.Bool("disable", false, "Disable an existing admin account instead of enabling it")
	flag.Parse()

	normEmail := strings.ToLower(strings.TrimSpace(*email))
	if normEmail == "" || !strings.Contains(normEmail, "@") {
		fmt.Fprintln(os.Stderr, "error: valid --email is required")
		os.Exit(1)
	}

	rawPassword := *password
	if rawPassword == "" {
		rawPassword = os.Getenv("ADMIN_SEED_PASSWORD")
	}

	normRole := strings.ToLower(strings.TrimSpace(*role))
	switch normRole {
	case "super_admin", "support", "ops":
	default:
		fmt.Fprintln(os.Stderr, "error: --role must be one of super_admin, support, ops")
		os.Exit(1)
	}

	cfg, err := config.Load()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: load config: %v\n", err)
		os.Exit(1)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	pool, err := database.Open(ctx, cfg)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: connect database: %v\n", err)
		os.Exit(1)
	}
	defer pool.Close()

	if *disable {
		tag, err := pool.Exec(ctx, `UPDATE platform_admins SET is_active = false, updated_at = now() WHERE LOWER(email) = $1`, normEmail)
		if err != nil {
			fmt.Fprintf(os.Stderr, "error: disable admin: %v\n", err)
			os.Exit(1)
		}
		_, _ = pool.Exec(ctx, `UPDATE platform_admin_sessions SET revoked_at = now() WHERE admin_id IN (SELECT id FROM platform_admins WHERE LOWER(email) = $1) AND revoked_at IS NULL`, normEmail)
		fmt.Printf("disabled %d admin account(s) for %s\n", tag.RowsAffected(), normEmail)
		return
	}

	if err := auth.ValidatePassword(rawPassword); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}

	hasher := auth.NewPasswordHasher(auth.LaunchArgon2idParams())
	hash, err := hasher.Hash(rawPassword)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: hash password: %v\n", err)
		os.Exit(1)
	}

	var id int64
	err = pool.QueryRow(ctx, `
		INSERT INTO platform_admins (email, full_name, role, password_hash, is_active)
		VALUES ($1, $2, $3, $4, true)
		ON CONFLICT (email) DO UPDATE
		SET full_name = EXCLUDED.full_name,
		    role = EXCLUDED.role,
		    password_hash = EXCLUDED.password_hash,
		    is_active = true,
		    updated_at = now()
		RETURNING id`, normEmail, strings.TrimSpace(*name), normRole, hash).Scan(&id)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: upsert platform admin: %v\n", err)
		os.Exit(1)
	}

	fmt.Printf("platform admin ready: id=%d email=%s role=%s active=true\n", id, normEmail, normRole)
}
