package finance

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/rekordly/rekordly-api/internal/auth"
)

const (
	adminSessionCookieName = "rekordly_admin_session"
	adminCSRFCookieName    = "rekordly_admin_csrf"
	adminSessionTTL        = 12 * time.Hour
	adminContextKey        = "rekordly_platform_admin"
)

type platformAdminCtxKey struct{}

func withPlatformAdminID(ctx context.Context, adminID int64) context.Context {
	return context.WithValue(ctx, platformAdminCtxKey{}, adminID)
}

func platformAdminIDFromCtx(ctx context.Context) int64 {
	if ctx == nil {
		return 0
	}
	if id, ok := ctx.Value(platformAdminCtxKey{}).(int64); ok {
		return id
	}
	return 0
}

type PlatformAdminIdentity struct {
	ID        int64     `json:"id"`
	Email     string    `json:"email"`
	FullName  string    `json:"full_name"`
	Role      string    `json:"role"`
	CSRFToken string    `json:"csrf_token,omitempty"`
	ExpiresAt time.Time `json:"expires_at,omitempty"`
}

var (
	errAdminInvalidCredentials = errors.New("invalid admin email or password")
	errAdminInactive           = errors.New("admin account is disabled")
	errAdminSessionInvalid     = errors.New("admin session is missing or expired")
	errAdminCSRFInvalid        = errors.New("admin csrf token is invalid")
)

func hashAdminToken(raw string) []byte {
	sum := sha256.Sum256([]byte(raw))
	return sum[:]
}

func randomAdminToken() (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(buf), nil
}

func (h *Handler) isSecureAdminCookie(c *gin.Context) bool {
	if c.Request != nil {
		if c.Request.TLS != nil {
			return true
		}
		if strings.EqualFold(c.GetHeader("X-Forwarded-Proto"), "https") {
			return true
		}
	}
	return false
}

func (s *Service) AuthenticatePlatformAdmin(ctx context.Context, email, password, userAgent, ipAddr string) (PlatformAdminIdentity, string, error) {
	normEmail := strings.ToLower(strings.TrimSpace(email))
	if normEmail == "" || password == "" {
		return PlatformAdminIdentity{}, "", errAdminInvalidCredentials
	}
	var admin PlatformAdminIdentity
	var passwordHash string
	var isActive bool
	err := s.pool.QueryRow(ctx, `
		SELECT id, email, full_name, role, password_hash, is_active
		FROM platform_admins
		WHERE LOWER(email) = $1
		LIMIT 1`, normEmail).Scan(&admin.ID, &admin.Email, &admin.FullName, &admin.Role, &passwordHash, &isActive)
	if err != nil {
		return PlatformAdminIdentity{}, "", errAdminInvalidCredentials
	}
	if !isActive {
		return PlatformAdminIdentity{}, "", errAdminInactive
	}
	hasher := auth.NewPasswordHasher(auth.LaunchArgon2idParams())
	ok, err := hasher.Verify(password, passwordHash)
	if err != nil || !ok {
		return PlatformAdminIdentity{}, "", errAdminInvalidCredentials
	}

	rawToken, err := randomAdminToken()
	if err != nil {
		return PlatformAdminIdentity{}, "", err
	}
	csrfToken, err := randomAdminToken()
	if err != nil {
		return PlatformAdminIdentity{}, "", err
	}
	expiresAt := time.Now().UTC().Add(adminSessionTTL)
	if _, err := s.pool.Exec(ctx, `
		INSERT INTO platform_admin_sessions (admin_id, token_digest, csrf_token, user_agent, ip_address, expires_at)
		VALUES ($1, $2, $3, $4, $5, $6)`,
		admin.ID, hashAdminToken(rawToken), csrfToken, strings.TrimSpace(userAgent), strings.TrimSpace(ipAddr), expiresAt); err != nil {
		return PlatformAdminIdentity{}, "", err
	}
	_, _ = s.pool.Exec(ctx, `UPDATE platform_admins SET last_login_at = now(), updated_at = now() WHERE id = $1`, admin.ID)
	admin.CSRFToken = csrfToken
	admin.ExpiresAt = expiresAt
	return admin, rawToken, nil
}

func (s *Service) ResolvePlatformAdminSession(ctx context.Context, rawToken string) (PlatformAdminIdentity, error) {
	rawToken = strings.TrimSpace(rawToken)
	if rawToken == "" {
		return PlatformAdminIdentity{}, errAdminSessionInvalid
	}
	var admin PlatformAdminIdentity
	var sessionID int64
	err := s.pool.QueryRow(ctx, `
		SELECT s.id, a.id, a.email, a.full_name, a.role, s.csrf_token, s.expires_at
		FROM platform_admin_sessions s
		JOIN platform_admins a ON a.id = s.admin_id
		WHERE s.token_digest = $1
		  AND s.revoked_at IS NULL
		  AND s.expires_at > now()
		  AND a.is_active = true
		LIMIT 1`, hashAdminToken(rawToken)).Scan(&sessionID, &admin.ID, &admin.Email, &admin.FullName, &admin.Role, &admin.CSRFToken, &admin.ExpiresAt)
	if err != nil {
		return PlatformAdminIdentity{}, errAdminSessionInvalid
	}
	_, _ = s.pool.Exec(ctx, `UPDATE platform_admin_sessions SET last_seen_at = now() WHERE id = $1 AND last_seen_at < now() - interval '2 minutes'`, sessionID)
	return admin, nil
}

func (s *Service) RevokePlatformAdminSession(ctx context.Context, rawToken string) {
	rawToken = strings.TrimSpace(rawToken)
	if rawToken == "" {
		return
	}
	_, _ = s.pool.Exec(ctx, `UPDATE platform_admin_sessions SET revoked_at = now() WHERE token_digest = $1 AND revoked_at IS NULL`, hashAdminToken(rawToken))
}

func extractAdminSessionToken(c *gin.Context) (string, bool) {
	if cookieVal, err := c.Cookie(adminSessionCookieName); err == nil && strings.TrimSpace(cookieVal) != "" {
		return strings.TrimSpace(cookieVal), true
	}
	if headerVal := strings.TrimSpace(c.GetHeader("X-Admin-Session")); headerVal != "" {
		return headerVal, false
	}
	return "", false
}

func getPlatformAdminFromContext(c *gin.Context) (PlatformAdminIdentity, bool) {
	val, exists := c.Get(adminContextKey)
	if !exists {
		return PlatformAdminIdentity{}, false
	}
	admin, ok := val.(PlatformAdminIdentity)
	return admin, ok && admin.ID > 0
}

// POST /api/v1/admin/auth/login
func (h *Handler) platformAdminLogin(c *gin.Context) {
	var in struct {
		Email    string `json:"email" binding:"required"`
		Password string `json:"password" binding:"required"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": "email and password are required"}})
		return
	}
	admin, rawToken, err := h.service.AuthenticatePlatformAdmin(c.Request.Context(), in.Email, in.Password, c.GetHeader("User-Agent"), c.ClientIP())
	if err != nil {
		status := http.StatusUnauthorized
		code := "INVALID_CREDENTIALS"
		msg := "Email or password is incorrect."
		if errors.Is(err, errAdminInactive) {
			status = http.StatusForbidden
			code = "ADMIN_DISABLED"
			msg = "This admin account has been disabled."
		}
		c.JSON(status, gin.H{"error": gin.H{"code": code, "message": msg}})
		return
	}

	secure := h.isSecureAdminCookie(c)
	maxAge := int(adminSessionTTL.Seconds())
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(adminSessionCookieName, rawToken, maxAge, "/", "", secure, true)
	c.SetCookie(adminCSRFCookieName, admin.CSRFToken, maxAge, "/", "", secure, false)
	c.Header("Cache-Control", "no-store")
	c.JSON(http.StatusOK, gin.H{"data": gin.H{
		"admin_id":          admin.ID,
		"user_id":           admin.ID,
		"email":             admin.Email,
		"display_name":      admin.FullName,
		"full_name":         admin.FullName,
		"role":              admin.Role,
		"is_platform_admin": true,
		"csrf_token":        admin.CSRFToken,
		"expires_at":        admin.ExpiresAt,
	}})
}

// POST /api/v1/admin/auth/logout
func (h *Handler) platformAdminLogout(c *gin.Context) {
	if rawToken, _ := extractAdminSessionToken(c); rawToken != "" {
		h.service.RevokePlatformAdminSession(c.Request.Context(), rawToken)
	}
	secure := h.isSecureAdminCookie(c)
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(adminSessionCookieName, "", -1, "/", "", secure, true)
	c.SetCookie(adminCSRFCookieName, "", -1, "/", "", secure, false)
	c.Header("Cache-Control", "no-store")
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"status": "logged_out"}})
}

func isMutatingMethod(method string) bool {
	switch method {
	case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
		return true
	default:
		return false
	}
}

func verifyAdminCSRF(expected, provided string) bool {
	if expected == "" || provided == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(expected), []byte(provided)) == 1
}
