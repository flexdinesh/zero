package web

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"

	"github.com/flexdinesh/zero/pkg/contract"
)

// Editing (decision 0196): POST /api/save writes a document and POST
// /api/buffer-diff compares unsaved text with it, both through
// app.Documents. Like walkthrough publishing, they accept JSON only, from no
// foreign origin.

// maxEditRequest bounds a save or buffer-diff body: the 4 MiB edit limit
// with room for JSON escaping.
const maxEditRequest = 9 << 20

// decodeEdit reads a strict JSON edit request into request after the write
// guards; otherwise it answers 403, 415, 413, or 400 and returns false.
func decodeEdit(w http.ResponseWriter, r *http.Request, foreignOrigin string, request any) bool {
	if writeForeignOrigin(w, r, foreignOrigin) {
		return false
	}
	if writeNotJSON(w, r, "Send the request as Content-Type: application/json.") {
		return false
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxEditRequest))
	decoder.DisallowUnknownFields()
	err := decoder.Decode(request)
	if err == nil {
		if _, trailing := decoder.Token(); !errors.Is(trailing, io.EOF) {
			err = errors.New("data after the object")
		}
	}
	var tooLarge *http.MaxBytesError
	switch {
	case errors.As(err, &tooLarge):
		writeJSON(w, http.StatusRequestEntityTooLarge, errorResponse{Error: fmt.Sprintf("A request is at most %d MiB.", maxEditRequest>>20)})
		return false
	case err != nil:
		writeJSON(w, http.StatusBadRequest, errorResponse{Error: "Invalid request JSON: " + err.Error(), Code: contract.CodeInvalidRequest})
		return false
	}
	return true
}

func (a *App) serveSave(w http.ResponseWriter, r *http.Request) {
	var request contract.SaveDocument
	if !decodeEdit(w, r, "Files can't be changed from another site.", &request) {
		return
	}
	saved, err := a.app.Documents.Save(request)
	writeResult(w, saved, err)
}

func (a *App) serveBufferDiff(w http.ResponseWriter, r *http.Request) {
	var request contract.BufferDiffRequest
	if !decodeEdit(w, r, "Files can't be compared from another site.", &request) {
		return
	}
	diff, err := a.app.Documents.BufferDiff(request)
	writeResult(w, diff, err)
}
