-- name: CreateDocumentTemplate :one
INSERT INTO document_templates (
    workspace_id, name, kind, payload, idempotency_key, created_by_user_id
) VALUES (
    $1, $2, $3, $4, $5, $6
) RETURNING *;

-- name: GetDocumentTemplateByID :one
SELECT * FROM document_templates
WHERE id = $1 AND workspace_id = $2;

-- name: GetDocumentTemplateByIdempotency :one
SELECT * FROM document_templates
WHERE workspace_id = $1 AND idempotency_key = $2;

-- name: ListDocumentTemplates :many
SELECT * FROM document_templates
WHERE workspace_id = $1
  AND (sqlc.narg('kind')::text IS NULL OR kind = sqlc.narg('kind'))
ORDER BY id DESC
LIMIT $2;

-- name: DeleteDocumentTemplate :execrows
DELETE FROM document_templates
WHERE id = $1 AND workspace_id = $2;
