package web

import (
	"net/http"

	"github.com/flexdinesh/zero/pkg/contract"
)

// Committing (decision 0209): the writes accept JSON only, from no foreign
// origin, as editing does. Git and its hooks run on this machine.

const foreignCommit = "Commits can't be made from another site."

func (a *App) serveStage(w http.ResponseWriter, r *http.Request) {
	var request contract.StageRequest
	if !decodeEdit(w, r, foreignCommit, &request) {
		return
	}
	changes, err := a.app.Committing.Stage(r.Context(), request)
	writeResult(w, changes, err)
}

func (a *App) serveCommit(w http.ResponseWriter, r *http.Request) {
	var request contract.CommitRequest
	if !decodeEdit(w, r, foreignCommit, &request) {
		return
	}
	state, err := a.app.Committing.Commit(r.Context(), request)
	writeResult(w, state, err)
}

func (a *App) serveUndoCommit(w http.ResponseWriter, r *http.Request) {
	var request contract.UndoCommitRequest
	if !decodeEdit(w, r, foreignCommit, &request) {
		return
	}
	state, err := a.app.Committing.Undo(r.Context(), request)
	writeResult(w, state, err)
}

func (a *App) serveCancelCommit(w http.ResponseWriter, r *http.Request) {
	if writeForeignOrigin(w, r, foreignCommit) {
		return
	}
	state, err := a.app.Committing.Cancel(r.Context(), r.URL.Query().Get("project"))
	writeResult(w, state, err)
}
