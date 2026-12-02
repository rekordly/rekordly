package finance

// Public contact form: anyone can send a message from the website's contact
// page; it is stored for the Rekordly team to read and answer.

import (
	"context"
	"errors"
	"net/http"
	"net/mail"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
)

type ContactMessageInput struct {
	Name     string `json:"name"`
	FullName string `json:"full_name"`
	Email    string `json:"email"`
	Phone    string `json:"phone"`
	Company  string `json:"company"`
	Subject  string `json:"subject"`
	Message  string `json:"message"`
	Source   string `json:"source"`
	// Website is a honeypot: hidden from people, often filled in by bots.
	Website string `json:"website"`
}

type ContactMessage struct {
	ID        int64     `json:"id"`
	CreatedAt time.Time `json:"created_at"`
}

var errContactInvalid = errors.New("contact message is invalid")

type contactValidationError struct{ field, message string }

func (e contactValidationError) Error() string { return e.message }
func (e contactValidationError) Unwrap() error { return errContactInvalid }

func cleanContactInput(in ContactMessageInput) (ContactMessageInput, error) {
	if strings.TrimSpace(in.Name) == "" && strings.TrimSpace(in.FullName) != "" {
		in.Name = in.FullName
	}
	in.Name = strings.TrimSpace(in.Name)
	in.Email = strings.ToLower(strings.TrimSpace(in.Email))
	in.Message = strings.TrimSpace(in.Message)
	switch {
	case in.Name == "":
		return in, contactValidationError{"name", "Please enter your name."}
	case utf8.RuneCountInString(in.Name) > 120:
		return in, contactValidationError{"name", "Your name is too long."}
	case in.Email == "" || len(in.Email) > 254:
		return in, contactValidationError{"email", "Please enter a valid email address."}
	case in.Message == "":
		return in, contactValidationError{"message", "Please tell us how we can help."}
	case utf8.RuneCountInString(in.Message) > 5000:
		return in, contactValidationError{"message", "Your message is too long (5,000 characters at most)."}
	}
	if address, err := mail.ParseAddress(in.Email); err != nil || address.Address != in.Email || !strings.Contains(in.Email[strings.LastIndex(in.Email, "@")+1:], ".") {
		return in, contactValidationError{"email", "Please enter a valid email address."}
	}
	return in, nil
}

// SubmitContactMessage validates and stores a contact-page message. A filled
// honeypot is accepted silently (returns a zero ID) and nothing is stored.
func (s *Service) SubmitContactMessage(ctx context.Context, in ContactMessageInput, userAgent string) (ContactMessage, error) {
	if strings.TrimSpace(in.Website) != "" {
		return ContactMessage{CreatedAt: time.Now()}, nil
	}
	clean, err := cleanContactInput(in)
	if err != nil {
		return ContactMessage{}, err
	}
	if len(userAgent) > 400 {
		userAgent = userAgent[:400]
	}
	var out ContactMessage
	err = s.pool.QueryRow(ctx, `
		INSERT INTO contact_messages (name, email, message, user_agent)
		VALUES ($1, $2, $3, $4)
		RETURNING id, created_at
	`, clean.Name, clean.Email, clean.Message, userAgent).Scan(&out.ID, &out.CreatedAt)
	if err == nil {
		source := strings.TrimSpace(in.Source)
		if source == "" {
			source = "website"
		}
		_, _ = s.pool.Exec(ctx, `
			INSERT INTO contact_inquiries (full_name, email, phone, company, subject, message, source)
			VALUES ($1, $2, $3, $4, $5, $6, $7)`,
			clean.Name, clean.Email, strings.TrimSpace(in.Phone), strings.TrimSpace(in.Company), strings.TrimSpace(in.Subject), clean.Message, source)
	}
	return out, err
}

func (h *Handler) RegisterContactRoutes(public *gin.RouterGroup) {
	public.POST("/public/contact", h.submitContactMessage)
}

func (h *Handler) submitContactMessage(c *gin.Context) {
	var in ContactMessageInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": "Please fill in your name, email and message."}})
		return
	}
	msg, err := h.service.SubmitContactMessage(c.Request.Context(), in, c.GetHeader("User-Agent"))
	if err != nil {
		var invalid contactValidationError
		if errors.As(err, &invalid) {
			c.JSON(http.StatusUnprocessableEntity, gin.H{"error": gin.H{"code": "VALIDATION_FAILED", "message": invalid.message, "field": invalid.field}})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "CONTACT_FAILED", "message": "We couldn't send your message. Please try again."}})
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": gin.H{"received": true, "received_at": msg.CreatedAt}})
}
