-- name: ListDocumentStatuses :many
SELECT id, display_status::text AS display_status, status_tags::text[] AS status_tags
FROM customer_document_statuses
WHERE workspace_id = sqlc.arg('workspace_id') AND document_type = sqlc.arg('document_type')
  AND id = ANY(sqlc.arg('ids')::bigint[]);

-- name: GetQuotationStatusSummary :one
SELECT COUNT(*) FILTER (WHERE display_status = 'draft') AS draft,
       COUNT(*) FILTER (WHERE display_status = 'sent') AS awaiting,
       COUNT(*) FILTER (WHERE display_status = 'accepted') AS accepted,
       COUNT(*) FILTER (WHERE display_status = 'converted') AS converted
FROM customer_document_statuses
WHERE workspace_id = $1 AND document_type = 'quote';
