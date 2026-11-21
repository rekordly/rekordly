package finance

import (
	"context"
	"fmt"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/db"
)

func (h *Handler) authorizeAssetReceipt(c *gin.Context) {
	ws, ok := requireAssetWrite(c)
	if !ok {
		return
	}
	var in evidenceUploadAuthorizationRequest
	if err := c.ShouldBindJSON(&in); err != nil {
		moneyCaptureServiceError(c, ErrEvidenceAsset)
		return
	}
	size, err := strconv.ParseInt(in.SizeBytes, 10, 64)
	if err != nil {
		moneyCaptureServiceError(c, ErrEvidenceAsset)
		return
	}
	if h.service.evidenceUploader == nil {
		moneyCaptureServiceError(c, ErrEvidenceUnavailable)
		return
	}
	// A negative scope reserves the existing evidence folder format for asset
	// receipts. Money record drafts always have positive IDs.
	authorization, err := h.service.evidenceUploader.Authorize(ws.WorkspaceID, -ws.UserID, in.FileName, in.MimeType, size)
	if err != nil {
		moneyCaptureServiceError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"upload": authorization}})
}

func (h *Handler) registerAssetReceipt(c *gin.Context) {
	ws, ok := requireAssetWrite(c)
	if !ok {
		return
	}
	var in EvidenceRegistrationInput
	if err := c.ShouldBindJSON(&in); err != nil {
		moneyCaptureServiceError(c, ErrEvidenceAsset)
		return
	}
	asset, err := h.service.registerAssetReceipt(c.Request.Context(), ws.WorkspaceID, ws.UserID, in)
	if err != nil {
		moneyCaptureServiceError(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": gin.H{"evidence": evidenceAssetsView([]db.EvidenceAsset{asset})[0]}})
}

func assetReceiptPrefix(workspaceID, userID int64) string {
	return fmt.Sprintf("rekordly/evidence/w%d/d%d/", workspaceID, -userID)
}

func (s *Service) registerAssetReceipt(ctx context.Context, workspaceID, userID int64, in EvidenceRegistrationInput) (db.EvidenceAsset, error) {
	if s.evidenceUploader == nil {
		return db.EvidenceAsset{}, ErrEvidenceUnavailable
	}
	size, err := strconv.ParseInt(in.SizeBytes, 10, 64)
	if err != nil {
		return db.EvidenceAsset{}, ErrEvidenceAsset
	}
	if err := validateEvidenceIntent(in.FileName, in.MimeType, size); err != nil {
		return db.EvidenceAsset{}, err
	}
	assetID := strings.TrimSpace(in.AssetID)
	if !strings.HasPrefix(assetID, assetReceiptPrefix(workspaceID, userID)) || strings.Contains(assetID, "..") {
		return db.EvidenceAsset{}, ErrEvidenceAsset
	}
	id, err := s.queries.GetAssetReceiptIDByPublicID(ctx, db.GetAssetReceiptIDByPublicIDParams{
		WorkspaceID: workspaceID, UploadedByUserID: pgtype.Int8{Int64: userID, Valid: true}, AssetID: assetID,
	})
	if err == nil {
		return s.queries.GetEvidenceAssetByID(ctx, db.GetEvidenceAssetByIDParams{WorkspaceID: workspaceID, ID: id})
	}
	if !isNoRows(err) {
		return db.EvidenceAsset{}, err
	}
	verified, err := s.evidenceUploader.Verify(ctx, assetID)
	if err != nil {
		return db.EvidenceAsset{}, err
	}
	if verified.Bytes != size || verified.MimeType != strings.ToLower(strings.TrimSpace(in.MimeType)) {
		return db.EvidenceAsset{}, ErrEvidenceAsset
	}
	return s.queries.CreateDocumentEvidenceAsset(ctx, db.CreateDocumentEvidenceAssetParams{
		WorkspaceID: workspaceID, UploadedByUserID: pgtype.Int8{Int64: userID, Valid: true},
		StorageProvider: "cloudinary", AssetID: assetID, DeliveryType: "authenticated",
		OriginalFileName: filepath.Base(in.FileName), ByteSize: size, MimeType: verified.MimeType,
		Sha256Hash: optionalPgText(in.SHA256Hash), Status: "verified",
	})
}
