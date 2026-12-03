package server

import (
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/rekordly/rekordly-api/internal/config"
)

const (
	defaultJSONBodyLimitBytes   = 2 << 20  // 2 MiB for standard API JSON requests
	defaultUploadBodyLimitBytes = 15 << 20 // 15 MiB for file/CSV import & attachment routes
)

// securityHeadersMiddleware sets baseline defensive HTTP response headers on every response.
func securityHeadersMiddleware(cfg config.Config) gin.HandlerFunc {
	isProd := strings.EqualFold(strings.TrimSpace(cfg.Environment), "production")
	return func(c *gin.Context) {
		h := c.Writer.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "strict-origin-when-cross-origin")
		h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		if isProd {
			h.Set("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
		}
		c.Next()
	}
}

// requestBodyLimitMiddleware protects the API against oversized payload DoS attacks.
func requestBodyLimitMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.Request.Body == nil || c.Request.Method == http.MethodGet || c.Request.Method == http.MethodHead || c.Request.Method == http.MethodOptions {
			c.Next()
			return
		}
		limit := int64(defaultJSONBodyLimitBytes)
		path := c.Request.URL.Path
		if strings.Contains(path, "/import") || strings.Contains(path, "/upload") || strings.Contains(path, "/attachments") || strings.Contains(path, "/documents") {
			limit = defaultUploadBodyLimitBytes
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, limit)
		c.Next()
	}
}

type tokenBucket struct {
	tokens   float64
	lastSeen time.Time
}

type ipRateLimiter struct {
	mu      sync.Mutex
	buckets map[string]*tokenBucket
	rate    float64 // tokens per second
	burst   float64
	lastGC  time.Time
}

func newIPRateLimiter(perMinute float64, burst float64) *ipRateLimiter {
	return &ipRateLimiter{
		buckets: make(map[string]*tokenBucket, 256),
		rate:    perMinute / 60.0,
		burst:   burst,
		lastGC:  time.Now(),
	}
}

func (l *ipRateLimiter) allow(key string) bool {
	now := time.Now()
	l.mu.Lock()
	defer l.mu.Unlock()

	if now.Sub(l.lastGC) > 5*time.Minute || len(l.buckets) > 20000 {
		for k, b := range l.buckets {
			if now.Sub(b.lastSeen) > 5*time.Minute {
				delete(l.buckets, k)
			}
		}
		l.lastGC = now
	}

	b, ok := l.buckets[key]
	if !ok {
		l.buckets[key] = &tokenBucket{tokens: l.burst - 1, lastSeen: now}
		return true
	}
	elapsed := now.Sub(b.lastSeen).Seconds()
	b.tokens += elapsed * l.rate
	if b.tokens > l.burst {
		b.tokens = l.burst
	}
	b.lastSeen = now
	if b.tokens < 1 {
		return false
	}
	b.tokens -= 1
	return true
}

// rateLimitMiddleware enforces per-IP token-bucket rate limiting:
//   - Public & auth routes: 60 req/min (burst 30)
//   - Authenticated API routes: 300 req/min (burst 100)
//   - Healthchecks and provider webhooks are exempt.
func rateLimitMiddleware() gin.HandlerFunc {
	publicLimiter := newIPRateLimiter(60, 30)
	apiLimiter := newIPRateLimiter(300, 100)

	return func(c *gin.Context) {
		path := c.Request.URL.Path
		if strings.HasPrefix(path, "/health") || path == "/api/v1/health" || strings.HasPrefix(path, "/api/v1/webhooks/") {
			c.Next()
			return
		}
		ip := c.ClientIP()
		if ip == "" {
			ip = "unknown"
		}
		isPublic := strings.HasPrefix(path, "/api/v1/public/") ||
			strings.HasPrefix(path, "/api/v1/s/") ||
			strings.HasPrefix(path, "/api/v1/auth/") ||
			strings.HasPrefix(path, "/api/v1/admin/auth/")
		var allowed bool
		if isPublic {
			allowed = publicLimiter.allow("pub:" + ip)
		} else {
			allowed = apiLimiter.allow("api:" + ip)
		}
		if !allowed {
			c.Header("Retry-After", "60")
			c.AbortWithStatusJSON(http.StatusTooManyRequests, gin.H{
				"error": gin.H{
					"code":    "RATE_LIMITED",
					"message": "Too many requests. Please slow down and try again shortly.",
				},
			})
			return
		}
		c.Next()
	}
}
