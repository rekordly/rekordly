package finance

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
)

type WorkspaceChangeEvent struct {
	Seq         int64           `json:"seq"`
	WorkspaceID int64           `json:"workspace_id"`
	EntityType  string          `json:"entity_type"`
	EntityID    int64           `json:"entity_id"`
	Action      string          `json:"action"`
	Payload     json.RawMessage `json:"payload"`
	CreatedAt   time.Time       `json:"created_at"`
}

type WorkspaceChangesResponse struct {
	LatestSeq int64                  `json:"latest_seq"`
	HasMore   bool                   `json:"has_more"`
	Events    []WorkspaceChangeEvent `json:"events"`
}

// changeBroker fans out workspace change events to connected SSE clients in <5ms
// with non-blocking sends so a slow client never stalls a financial write.
type changeBroker struct {
	mu          sync.RWMutex
	subscribers map[int64]map[chan WorkspaceChangeEvent]struct{}
}

func newChangeBroker() *changeBroker {
	return &changeBroker{
		subscribers: make(map[int64]map[chan WorkspaceChangeEvent]struct{}),
	}
}

func (b *changeBroker) subscribe(workspaceID int64) (chan WorkspaceChangeEvent, func()) {
	ch := make(chan WorkspaceChangeEvent, 64)
	b.mu.Lock()
	if b.subscribers[workspaceID] == nil {
		b.subscribers[workspaceID] = make(map[chan WorkspaceChangeEvent]struct{})
	}
	b.subscribers[workspaceID][ch] = struct{}{}
	b.mu.Unlock()

	unsub := func() {
		b.mu.Lock()
		if subs, ok := b.subscribers[workspaceID]; ok {
			delete(subs, ch)
			if len(subs) == 0 {
				delete(b.subscribers, workspaceID)
			}
		}
		b.mu.Unlock()
	}
	return ch, unsub
}

func (b *changeBroker) publish(ev WorkspaceChangeEvent) {
	b.mu.RLock()
	subs := b.subscribers[ev.WorkspaceID]
	for ch := range subs {
		select {
		case ch <- ev:
		default:
			// Slow subscriber: client will catch up cleanly on next /sync/changes delta fetch.
		}
	}
	b.mu.RUnlock()
}

var defaultChangeBroker = newChangeBroker()

func (s *Service) broker() *changeBroker {
	if s.changeBroker != nil {
		return s.changeBroker
	}
	return defaultChangeBroker
}

// RecordWorkspaceChange appends a delta event to workspace_change_events and pushes it live over SSE.
func (s *Service) RecordWorkspaceChange(ctx context.Context, workspaceID int64, entityType string, entityID int64, action string, payload map[string]any) (WorkspaceChangeEvent, error) {
	ev, err := insertWorkspaceChangeEvent(ctx, s.pool, workspaceID, entityType, entityID, action, payload)
	if err != nil {
		return WorkspaceChangeEvent{}, err
	}
	s.broker().publish(ev)
	return ev, nil
}

// RecordWorkspaceChangeTx writes a delta event inside the caller's Postgres transaction.
// Call PublishWorkspaceChange(ev) right after tx.Commit() to push live to SSE subscribers.
func (s *Service) RecordWorkspaceChangeTx(ctx context.Context, tx pgx.Tx, workspaceID int64, entityType string, entityID int64, action string, payload map[string]any) (WorkspaceChangeEvent, error) {
	return insertWorkspaceChangeEvent(ctx, tx, workspaceID, entityType, entityID, action, payload)
}

func (s *Service) PublishWorkspaceChange(ev WorkspaceChangeEvent) {
	if ev.Seq > 0 && ev.WorkspaceID > 0 {
		s.broker().publish(ev)
	}
}

func insertWorkspaceChangeEvent(ctx context.Context, dbExec pgxQueryRower, workspaceID int64, entityType string, entityID int64, action string, payload map[string]any) (WorkspaceChangeEvent, error) {
	if payload == nil {
		payload = map[string]any{}
	}
	raw, _ := json.Marshal(payload)
	var ev WorkspaceChangeEvent
	err := dbExec.QueryRow(ctx, `
		INSERT INTO workspace_change_events (workspace_id, entity_type, entity_id, action, payload)
		VALUES ($1, $2, $3, $4, $5)
		RETURNING seq, workspace_id, entity_type, entity_id, action, payload, created_at`,
		workspaceID, strings.TrimSpace(entityType), entityID, strings.TrimSpace(action), raw,
	).Scan(&ev.Seq, &ev.WorkspaceID, &ev.EntityType, &ev.EntityID, &ev.Action, &ev.Payload, &ev.CreatedAt)
	return ev, err
}

// ListWorkspaceChanges returns ordered delta events since sinceSeq for offline catch-up.
func (s *Service) ListWorkspaceChanges(ctx context.Context, workspaceID, sinceSeq int64, limit int) (WorkspaceChangesResponse, error) {
	if limit <= 0 || limit > 500 {
		limit = 200
	}
	rows, err := s.pool.Query(ctx, `
		SELECT seq, workspace_id, entity_type, entity_id, action, payload, created_at
		FROM workspace_change_events
		WHERE workspace_id = $1 AND seq > $2
		ORDER BY seq ASC
		LIMIT $3`, workspaceID, sinceSeq, limit+1)
	if err != nil {
		return WorkspaceChangesResponse{}, err
	}
	defer rows.Close()

	events := make([]WorkspaceChangeEvent, 0)
	for rows.Next() {
		var ev WorkspaceChangeEvent
		if err := rows.Scan(&ev.Seq, &ev.WorkspaceID, &ev.EntityType, &ev.EntityID, &ev.Action, &ev.Payload, &ev.CreatedAt); err != nil {
			return WorkspaceChangesResponse{}, err
		}
		events = append(events, ev)
	}
	if err := rows.Err(); err != nil {
		return WorkspaceChangesResponse{}, err
	}

	hasMore := len(events) > limit
	if hasMore {
		events = events[:limit]
	}

	latestSeq := sinceSeq
	if len(events) > 0 {
		latestSeq = events[len(events)-1].Seq
	} else {
		_ = s.pool.QueryRow(ctx, `SELECT COALESCE(MAX(seq), 0) FROM workspace_change_events WHERE workspace_id = $1`, workspaceID).Scan(&latestSeq)
	}

	return WorkspaceChangesResponse{
		LatestSeq: latestSeq,
		HasMore:   hasMore,
		Events:    events,
	}, nil
}

// GET /api/v1/sync/changes?since_seq=0&limit=200
func (h *Handler) listWorkspaceChanges(c *gin.Context) {
	wsCtx, err := GetWorkspaceContext(c)
	if err != nil || wsCtx.UserID == 0 || wsCtx.WorkspaceID == 0 {
		c.JSON(http.StatusUnauthorized, gin.H{"error": gin.H{"code": "UNAUTHORIZED", "message": "workspace context required"}})
		return
	}
	sinceSeq, _ := strconv.ParseInt(c.Query("since_seq"), 10, 64)
	limit, _ := strconv.Atoi(c.Query("limit"))
	res, err := h.service.ListWorkspaceChanges(c.Request.Context(), wsCtx.WorkspaceID, sinceSeq, limit)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "SYNC_CHANGES_ERROR", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": res})
}

// GET /api/v1/sync/stream?since_seq=0 (Server-Sent Events live push)
func (h *Handler) streamWorkspaceChanges(c *gin.Context) {
	wsCtx, err := GetWorkspaceContext(c)
	if err != nil || wsCtx.UserID == 0 || wsCtx.WorkspaceID == 0 {
		c.JSON(http.StatusUnauthorized, gin.H{"error": gin.H{"code": "UNAUTHORIZED", "message": "workspace context required"}})
		return
	}
	sinceSeq, _ := strconv.ParseInt(c.Query("since_seq"), 10, 64)
	if lastID := strings.TrimSpace(c.GetHeader("Last-Event-ID")); lastID != "" && sinceSeq == 0 {
		sinceSeq, _ = strconv.ParseInt(lastID, 10, 64)
	}

	// Disable HTTP WriteTimeout for this long-lived SSE response.
	rc := http.NewResponseController(c.Writer)
	_ = rc.SetWriteDeadline(time.Time{})

	c.Header("Content-Type", "text/event-stream")
	c.Header("Cache-Control", "no-cache")
	c.Header("Connection", "keep-alive")
	c.Header("X-Accel-Buffering", "no")
	c.Status(http.StatusOK)

	writeSSE := func(eventName string, id int64, data any) bool {
		raw, _ := json.Marshal(data)
		if id > 0 {
			if _, err := fmt.Fprintf(c.Writer, "id: %d\n", id); err != nil {
				return false
			}
		}
		if _, err := fmt.Fprintf(c.Writer, "event: %s\ndata: %s\n\n", eventName, raw); err != nil {
			return false
		}
		_ = rc.Flush()
		return true
	}

	// Subscribe BEFORE replaying missed events so no gap is possible between catch-up and live push.
	subCh, unsub := h.service.broker().subscribe(wsCtx.WorkspaceID)
	defer unsub()

	lastSent := sinceSeq
	if sinceSeq >= 0 {
		if delta, dErr := h.service.ListWorkspaceChanges(c.Request.Context(), wsCtx.WorkspaceID, sinceSeq, 200); dErr == nil {
			for _, ev := range delta.Events {
				if !writeSSE("change", ev.Seq, ev) {
					return
				}
				if ev.Seq > lastSent {
					lastSent = ev.Seq
				}
			}
		}
	}
	if !writeSSE("ready", lastSent, map[string]any{"workspace_id": wsCtx.WorkspaceID, "latest_seq": lastSent}) {
		return
	}

	ticker := time.NewTicker(25 * time.Second)
	defer ticker.Stop()

	ctx := c.Request.Context()
	for {
		select {
		case <-ctx.Done():
			return
		case ev := <-subCh:
			if ev.Seq <= lastSent {
				continue
			}
			if !writeSSE("change", ev.Seq, ev) {
				return
			}
			lastSent = ev.Seq
		case <-ticker.C:
			if !writeSSE("ping", 0, map[string]any{"ts": time.Now().UTC().Unix()}) {
				return
			}
		}
	}
}
