package finance

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/db"
)

type CreateDocumentTemplateInput struct {
	Name           string          `json:"name" binding:"required"`
	Kind           string          `json:"kind" binding:"required"`
	Payload        json.RawMessage `json:"payload" binding:"required"`
	IdempotencyKey string          `json:"idempotency_key"`
}

type DocumentTemplateView struct {
	ID          int64           `json:"id"`
	WorkspaceID int64           `json:"workspace_id"`
	Name        string          `json:"name"`
	Kind        string          `json:"kind"`
	Payload     json.RawMessage `json:"payload"`
	CreatedAt   string          `json:"created_at"`
	UpdatedAt   string          `json:"updated_at"`
}

func toDocumentTemplateView(t db.DocumentTemplate) DocumentTemplateView {
	payload := json.RawMessage(t.Payload)
	if len(payload) == 0 {
		payload = json.RawMessage(`{}`)
	}
	return DocumentTemplateView{
		ID:          t.ID,
		WorkspaceID: t.WorkspaceID,
		Name:        t.Name,
		Kind:        t.Kind,
		Payload:     payload,
		CreatedAt:   t.CreatedAt.Time.UTC().Format("2006-01-02T15:04:05Z07:00"),
		UpdatedAt:   t.UpdatedAt.Time.UTC().Format("2006-01-02T15:04:05Z07:00"),
	}
}

func (s *Service) CreateDocumentTemplate(ctx context.Context, workspaceID, userID int64, in CreateDocumentTemplateInput) (DocumentTemplateView, error) {
	name := strings.TrimSpace(in.Name)
	if name == "" {
		return DocumentTemplateView{}, errors.New("template name is required")
	}
	kind := strings.ToLower(strings.TrimSpace(in.Kind))
	if kind != "estimate" && kind != "invoice" {
		return DocumentTemplateView{}, errors.New("template kind must be estimate or invoice")
	}
	if len(in.Payload) == 0 || !json.Valid(in.Payload) {
		return DocumentTemplateView{}, errors.New("template payload must be valid JSON")
	}

	idempKey := strings.TrimSpace(in.IdempotencyKey)
	if idempKey != "" {
		existing, err := s.queries.GetDocumentTemplateByIdempotency(ctx, db.GetDocumentTemplateByIdempotencyParams{
			WorkspaceID:    workspaceID,
			IdempotencyKey: pgtype.Text{String: idempKey, Valid: true},
		})
		if err == nil {
			return toDocumentTemplateView(existing), nil
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return DocumentTemplateView{}, err
		}
	}

	rec, err := s.queries.CreateDocumentTemplate(ctx, db.CreateDocumentTemplateParams{
		WorkspaceID:     workspaceID,
		Name:            name,
		Kind:            kind,
		Payload:         []byte(in.Payload),
		IdempotencyKey:  pgtype.Text{String: idempKey, Valid: idempKey != ""},
		CreatedByUserID: pgtype.Int8{Int64: userID, Valid: userID > 0},
	})
	if err != nil {
		return DocumentTemplateView{}, fmt.Errorf("create document template: %w", err)
	}
	return toDocumentTemplateView(rec), nil
}

func (s *Service) ListDocumentTemplates(ctx context.Context, workspaceID int64, kind string, limit int32) ([]DocumentTemplateView, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	var kindParam pgtype.Text
	k := strings.ToLower(strings.TrimSpace(kind))
	if k != "" {
		if k != "estimate" && k != "invoice" {
			return nil, errors.New("kind must be estimate or invoice")
		}
		kindParam = pgtype.Text{String: k, Valid: true}
	}
	rows, err := s.queries.ListDocumentTemplates(ctx, db.ListDocumentTemplatesParams{
		WorkspaceID: workspaceID,
		Limit:       limit,
		Kind:        kindParam,
	})
	if err != nil {
		return nil, err
	}
	out := make([]DocumentTemplateView, 0, len(rows))
	for _, r := range rows {
		out = append(out, toDocumentTemplateView(r))
	}
	return out, nil
}

func (s *Service) DeleteDocumentTemplate(ctx context.Context, workspaceID, id int64) error {
	affected, err := s.queries.DeleteDocumentTemplate(ctx, db.DeleteDocumentTemplateParams{
		ID:          id,
		WorkspaceID: workspaceID,
	})
	if err != nil {
		return err
	}
	if affected == 0 {
		return ErrNotFound
	}
	return nil
}
