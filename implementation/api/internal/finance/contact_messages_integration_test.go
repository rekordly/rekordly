package finance_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/rekordly/rekordly-api/internal/finance"
	"github.com/stretchr/testify/require"
)

func TestPublicContactMessages(t *testing.T) {
	pool := testPool(t)
	gin.SetMode(gin.TestMode)
	router := gin.New()
	finance.NewHandler(finance.NewService(pool), nil).RegisterContactRoutes(router.Group("/api/v1"))

	post := func(body map[string]string) *httptest.ResponseRecorder {
		raw, _ := json.Marshal(body)
		request := httptest.NewRequest(http.MethodPost, "/api/v1/public/contact", bytes.NewReader(raw))
		request.Header.Set("Content-Type", "application/json")
		request.Header.Set("User-Agent", "contact-test")
		response := httptest.NewRecorder()
		router.ServeHTTP(response, request)
		return response
	}
	ctx := context.Background()
	email := "contact-test@example.com"
	t.Cleanup(func() { _, _ = pool.Exec(ctx, `DELETE FROM contact_messages WHERE email = $1`, email) })

	t.Run("stores a valid message", func(t *testing.T) {
		response := post(map[string]string{"name": "  Ada Okafor ", "email": " Contact-Test@Example.com ", "message": "How do I add staff?"})
		require.Equal(t, http.StatusCreated, response.Code, response.Body.String())
		var name, message, agent, status string
		require.NoError(t, pool.QueryRow(ctx, `SELECT name, message, user_agent, status FROM contact_messages WHERE email = $1 ORDER BY id DESC LIMIT 1`, email).Scan(&name, &message, &agent, &status))
		require.Equal(t, "Ada Okafor", name)
		require.Equal(t, "How do I add staff?", message)
		require.Equal(t, "contact-test", agent)
		require.Equal(t, "new", status)
	})

	t.Run("rejects missing or bad fields", func(t *testing.T) {
		for _, body := range []map[string]string{
			{"name": "", "email": email, "message": "Hi"},
			{"name": "Ada", "email": "not-an-email", "message": "Hi"},
			{"name": "Ada", "email": "ada@localhost", "message": "Hi"},
			{"name": "Ada", "email": email, "message": "   "},
		} {
			response := post(body)
			require.Equal(t, http.StatusUnprocessableEntity, response.Code, response.Body.String())
		}
	})

	t.Run("drops honeypot submissions without storing", func(t *testing.T) {
		var before, after int
		require.NoError(t, pool.QueryRow(ctx, `SELECT count(*) FROM contact_messages WHERE email = $1`, email).Scan(&before))
		response := post(map[string]string{"name": "Bot", "email": email, "message": "spam", "website": "http://spam.example"})
		require.Equal(t, http.StatusCreated, response.Code)
		require.NoError(t, pool.QueryRow(ctx, `SELECT count(*) FROM contact_messages WHERE email = $1`, email).Scan(&after))
		require.Equal(t, before, after)
	})
}
