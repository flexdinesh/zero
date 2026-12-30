package cmd

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/draw"
	"image/png"
	"io"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/flexdinesh/zero/internal/app"
	"github.com/flexdinesh/zero/internal/daemon"
	"github.com/flexdinesh/zero/internal/document"
	"github.com/flexdinesh/zero/internal/feedback"
	"github.com/flexdinesh/zero/internal/projects"
	"github.com/flexdinesh/zero/internal/sandbox"
	"github.com/flexdinesh/zero/pkg/contract"
	"github.com/spf13/cobra"
)

// Review feedback without a server (decision 0120): the CLI is the agent's
// interface. It reads and writes the store the server uses, through the
// application layer over the project as its own root, then tells a running
// daemon so open windows update.

// standaloneDepth is the scan depth of the application the CLI runs in
// process: none, as a served project's default (decision 0206).
const standaloneDepth = defaultDepth

// errFeedbackRejected is returned after a rejected request's problems are
// printed.
var errFeedbackRejected = errors.New("feedback not saved")

type feedbackOptions struct {
	cliName cliName
	project string
	json    bool
	// show and wait
	all bool
	// wait
	timeout time.Duration
	quiet   time.Duration
	// reply and comment
	message    string
	hasMessage bool
	name       string
	resolve    bool
	wontfix    bool
	reopen     bool
	path       string
	lines      string
	attach     string
	// attachment
	output  string
	crop    int
	cropSet bool
	// Test seams, not flags.
	feedbackDir string                 // "" uses feedback.DefaultDirectory()
	socket      string                 // "" uses daemon.DefaultSocket()
	getwd       func() (string, error) // nil uses os.Getwd
}

type feedbackRunner func(context.Context, feedbackOptions, []string, io.Reader, io.Writer, io.Writer) error

func newFeedbackCommand() *cobra.Command {
	command := &cobra.Command{
		Use:   "feedback",
		Short: "Read and answer review feedback without a running server",
		Long: "Review feedback threads start on diff and Source lines in zero. Agents read\n" +
			"the threads waiting on them and reply here; open windows update live.",
		Args:          cobra.NoArgs,
		SilenceUsage:  true,
		SilenceErrors: true,
		RunE:          func(command *cobra.Command, _ []string) error { return command.Help() },
	}
	add := func(use, short string, args cobra.PositionalArgs, run feedbackRunner, flags func(*cobra.Command, *feedbackOptions)) {
		var opts feedbackOptions
		sub := &cobra.Command{
			Use:           use,
			Short:         short,
			Args:          args,
			SilenceUsage:  true,
			SilenceErrors: true,
			RunE: func(command *cobra.Command, positional []string) error {
				opts.cliName = cliName(command.Root().Name())
				opts.hasMessage = command.Flags().Changed("message")
				opts.cropSet = command.Flags().Changed("crop")
				return run(command.Context(), opts, positional, command.InOrStdin(), command.OutOrStdout(), command.ErrOrStderr())
			},
		}
		sub.Flags().BoolVar(&opts.json, "json", false, "print the result as JSON")
		flags(sub, &opts)
		command.AddCommand(sub)
	}
	projectFlag := func(command *cobra.Command, opts *feedbackOptions) {
		command.Flags().StringVar(&opts.project, "project", "", "the project directory (default: the current directory's repository)")
	}
	messageFlags := func(command *cobra.Command, opts *feedbackOptions) {
		command.Flags().StringVarP(&opts.message, "message", "m", "", "the message in Markdown; - reads standard input")
		command.Flags().StringVar(&opts.name, "name", "", "the agent's name, shown beside its messages")
	}
	add("show [id]", "Print the threads waiting on the agent (--all for every thread)", cobra.MaximumNArgs(1), showFeedback, func(command *cobra.Command, opts *feedbackOptions) {
		projectFlag(command, opts)
		command.Flags().BoolVar(&opts.all, "all", false, "print every thread, not only those awaiting the agent")
	})
	add("wait [id]", "Wait until threads await the agent, then print them as show does", cobra.MaximumNArgs(1), waitFeedback, func(command *cobra.Command, opts *feedbackOptions) {
		projectFlag(command, opts)
		command.Flags().BoolVar(&opts.all, "all", false, "print every thread, not only those awaiting the agent")
		command.Flags().DurationVar(&opts.timeout, "timeout", defaultWaitTimeout, "stop waiting after this long, exit status 2 when nothing awaits the agent; 0 waits without limit")
		command.Flags().DurationVar(&opts.quiet, "quiet", defaultWaitQuiet, "once threads await the agent, wait until no feedback was written for this long, so a review's comments arrive together; 0 returns at once")
	})
	add("reply <id> <thread>", "Reply to a thread as the agent, optionally resolving it", cobra.ExactArgs(2), replyFeedback, func(command *cobra.Command, opts *feedbackOptions) {
		projectFlag(command, opts)
		messageFlags(command, opts)
		command.Flags().BoolVar(&opts.resolve, "resolve", false, "mark the thread resolved")
		command.Flags().BoolVar(&opts.wontfix, "wontfix", false, "decline the thread")
		command.Flags().BoolVar(&opts.reopen, "reopen", false, "reopen a resolved or declined thread")
		command.Flags().StringVar(&opts.attach, "attach", "", "a PNG to show with the reply, such as the fixed region captured again")
		command.MarkFlagsMutuallyExclusive("resolve", "wontfix", "reopen")
	})
	add("comment [id]", "Start a thread as the agent on a working-tree file", cobra.MaximumNArgs(1), commentFeedback, func(command *cobra.Command, opts *feedbackOptions) {
		projectFlag(command, opts)
		messageFlags(command, opts)
		command.Flags().StringVar(&opts.path, "path", "", "the project-relative file path")
		command.Flags().StringVar(&opts.lines, "lines", "", "the lines, 12 or 12-20 (default: the whole file)")
		_ = command.MarkFlagRequired("path")
	})
	add("list", "List the repository's feedback, one per branch", cobra.NoArgs, listFeedback, projectFlag)
	add("attachment <id> <attachment>", "Print a screenshot's file (a thread's or a reply's), or copy or crop it", cobra.ExactArgs(2), attachmentFeedback, func(command *cobra.Command, opts *feedbackOptions) {
		command.Flags().StringVarP(&opts.output, "output", "o", "", "copy the screenshot to this file; - writes standard output")
		command.Flags().IntVar(&opts.crop, "crop", defaultCropMargin, "write only the thread's rectangle plus this margin in image px; needs -o")
		command.Flags().Lookup("crop").NoOptDefVal = strconv.Itoa(defaultCropMargin)
	})
	return command
}

// feedbackHints words what a reader of feedback output does next: CLI
// commands for the CLI, tool calls for MCP (decision 0189).
type feedbackHints interface {
	// replyHint follows "Reply: " in show's header.
	replyHint(id string) string
	// showAllHint ends show's note that no thread awaits the agent.
	showAllHint() string
	// attachmentHint follows "Screenshot: " on a visual thread.
	attachmentHint(id, attachment string) string
	// imageHint follows "Image: " after a message with an image.
	imageHint(id, attachment string) string
	// showAll is how to read every thread of feedback id.
	showAll(id string) string
	// waitHint is how to wait again for feedback id, or the branch's when
	// id is empty.
	waitHint(id string) string
	// elsewhere is message plus where feedback is stored and how to run
	// command (the arguments after `zero feedback`) there.
	elsewhere(message, command string) error
}

func (name cliName) replyHint(id string) string {
	return fmt.Sprintf("%s feedback reply %s <thread> -m \"<what you did>\" [--resolve | --wontfix]", name, id)
}

func (cliName) showAllHint() string { return "Use --all to list every thread." }

func (name cliName) attachmentHint(id, attachment string) string {
	return fmt.Sprintf("%s feedback attachment %s %s [--crop -o region.png]", name, id, attachment)
}

func (name cliName) imageHint(id, attachment string) string {
	return fmt.Sprintf("%s feedback attachment %s %s [-o image.png]", name, id, attachment)
}

func (name cliName) showAll(id string) string {
	return name.String() + " feedback show " + id + " --all"
}

func (name cliName) waitHint(id string) string {
	return strings.TrimSpace(fmt.Sprintf("%s feedback wait %s", name, id))
}

func (cliName) elsewhere(message, command string) error { return elsewhere(message, command) }

func showFeedback(ctx context.Context, opts feedbackOptions, args []string, _ io.Reader, stdout, stderr io.Writer) error {
	id := ""
	if len(args) == 1 {
		id = args[0]
	}
	session, stored, shown, err := readFeedback(ctx, opts, id, opts.all)
	if err != nil {
		if opened, ok := sessionFailure(err); ok {
			return opened
		}
		return notHere(opts, opts.cliName, id, "show "+id, reportFeedbackError(err, stderr), err)
	}
	return printShown(opts, session, stored, shown, stdout)
}

// printShown prints feedback as show does: Markdown of shown's threads, or
// with --json the contract shape with screenshot paths.
func printShown(opts feedbackOptions, session feedbackSession, stored, shown contract.Feedback, stdout io.Writer) error {
	if opts.json {
		// Only the CLI names host paths: it reads the store it names.
		fill := func(attachment *contract.FeedbackAttachment) {
			if name, err := session.app.Feedback.AttachmentPath(contract.FeedbackAttachmentRequest{Project: session.root, ID: stored.ID, Attachment: attachment.ID}); err == nil {
				attachment.Path = name
			}
		}
		for _, thread := range shown.Threads {
			if visual := thread.Visual; visual != nil && visual.Available {
				fill(&visual.Attachment)
			}
			for _, message := range thread.Messages {
				if image := message.Image; image != nil && image.Available {
					fill(&image.Attachment)
				}
			}
		}
		return writeJSONLine(stdout, shown)
	}
	_, err := io.WriteString(stdout, feedbackMarkdown(opts.cliName, stored, shown.Threads, opts.all))
	return err
}

// Wait's defaults (decision 0198): the CLI's timeout fits under the 10
// minute cap agents' shells put on a command; the quiet window lets a
// review written as several comments arrive together.
const (
	defaultWaitTimeout = 9 * time.Minute
	defaultWaitQuiet   = 10 * time.Second
)

// ExitError ends zero with Code, printing Message when it has one.
type ExitError struct {
	Code    int
	Message string
}

func (e *ExitError) Error() string { return e.Message }

// errNothingYet is wait's exit when its timeout passes with no thread
// awaiting the agent: status 2, apart from 1 for failures.
var errNothingYet = &ExitError{Code: 2}

func waitFeedback(ctx context.Context, opts feedbackOptions, args []string, _ io.Reader, stdout, stderr io.Writer) error {
	id := ""
	if len(args) == 1 {
		id = args[0]
	}
	switch {
	case opts.timeout < 0:
		return fmt.Errorf("--timeout must be 0 (no limit) or more, not %s", opts.timeout)
	case opts.quiet < 0:
		return fmt.Errorf("--quiet must be 0 or more, not %s", opts.quiet)
	}
	session, stored, shown, ready, err := awaitFeedback(ctx, opts, id, opts.all, opts.timeout, opts.quiet)
	if err != nil {
		if opened, ok := sessionFailure(err); ok {
			return opened
		}
		if errors.Is(err, context.Canceled) {
			return errors.New("stopped waiting for feedback")
		}
		return notHere(opts, opts.cliName, id, "wait "+id, reportFeedbackError(err, stderr), err)
	}
	if ready || opts.json {
		if err := printShown(opts, session, stored, shown, stdout); err != nil || ready {
			return err
		}
		return errNothingYet
	}
	if _, err := io.WriteString(stdout, nothingYet(opts.cliName, stored.ID, opts.timeout)); err != nil {
		return err
	}
	return errNothingYet
}

// awaitFeedback waits up to timeout (0: no limit) for threads of feedback
// id, or the project's branch's, to await the agent with quiet since the
// last write, then reads it as readFeedback does. ready is false when the
// timeout passed with none awaiting; threads that await when it passes,
// inside the quiet window, are ready.
func awaitFeedback(ctx context.Context, opts feedbackOptions, id string, all bool, timeout, quiet time.Duration) (session feedbackSession, stored, shown contract.Feedback, ready bool, err error) {
	session, err = openFeedback(opts, id)
	if err != nil {
		return feedbackSession{}, contract.Feedback{}, contract.Feedback{}, false, errNoSession{err}
	}
	waitCtx, cancel := ctx, context.CancelFunc(func() {})
	if timeout > 0 {
		waitCtx, cancel = context.WithTimeout(ctx, timeout)
	}
	defer cancel()
	err = session.app.Feedback.Wait(waitCtx, contract.FeedbackRequest{Project: session.root, ID: id}, quiet)
	if err != nil && (!errors.Is(err, context.DeadlineExceeded) || ctx.Err() != nil) {
		return session, contract.Feedback{}, contract.Feedback{}, false, err
	}
	stored, shown, err = readSession(ctx, session, id, all)
	return session, stored, shown, err == nil && len(awaitingAgent(stored.Threads)) > 0, err
}

// nothingYet is wait's text when its timeout passes with no thread awaiting
// the agent: what happened and how to wait again.
func nothingYet(hints feedbackHints, id string, timeout time.Duration) string {
	return fmt.Sprintf("Nothing yet: no threads awaited you within %s.\nWait again: %s\n", durationText(timeout), hints.waitHint(id))
}

// durationText reads 9m as "9 minutes" and 50s as "50 seconds".
func durationText(d time.Duration) string {
	switch {
	case d >= time.Minute && d%time.Minute == 0:
		return count(int(d/time.Minute), "minute")
	case d >= time.Second && d%time.Second == 0:
		return count(int(d/time.Second), "second")
	}
	return d.String()
}

// errNoSession marks a failure to open the project, which is reported as
// is, never as feedback stored elsewhere.
type errNoSession struct{ error }

func (e errNoSession) Unwrap() error { return e.error }

// readFeedback reads feedback id, or the project's branch's when id is
// empty, and the threads to show: those awaiting the agent unless all.
func readFeedback(ctx context.Context, opts feedbackOptions, id string, all bool) (feedbackSession, contract.Feedback, contract.Feedback, error) {
	session, err := openFeedback(opts, id)
	if err != nil {
		return feedbackSession{}, contract.Feedback{}, contract.Feedback{}, errNoSession{err}
	}
	stored, shown, err := readSession(ctx, session, id, all)
	return session, stored, shown, err
}

// readSession reads feedback id, or the session's branch's, and the threads
// to show: those awaiting the agent unless all.
func readSession(ctx context.Context, session feedbackSession, id string, all bool) (contract.Feedback, contract.Feedback, error) {
	stored, err := session.app.Feedback.Get(ctx, contract.FeedbackRequest{Project: session.root, ID: id})
	if err != nil {
		return contract.Feedback{}, contract.Feedback{}, err
	}
	shown := stored
	if !all {
		shown.Threads = awaitingAgent(stored.Threads)
	}
	return stored, shown, nil
}

// postFeedbackReply posts the agent's message, with an optional status and
// image (a PNG file, "" for none; decision 0197), to thread number of
// feedback id and tells a running daemon.
func postFeedbackReply(ctx context.Context, opts feedbackOptions, id string, number int, body string, status contract.FeedbackStatus, name, attach string, stderr io.Writer) (contract.FeedbackThread, error) {
	var image []byte
	if attach != "" {
		data, err := readImageFile(attach)
		if err != nil {
			return contract.FeedbackThread{}, errNoSession{err}
		}
		image = data
	}
	session, err := openFeedback(opts, id)
	if err != nil {
		return contract.FeedbackThread{}, errNoSession{err}
	}
	draft := contract.FeedbackMessageDraft{Project: session.root, ID: id, Thread: number, Body: body, Status: status, Author: contract.FeedbackAuthorAgent, Name: name}
	if image != nil {
		// The image goes through the upload pipeline: checked, stripped,
		// staged, then taken by the message.
		upload, err := session.app.Feedback.UploadAttachment(session.root, image)
		if err != nil {
			return contract.FeedbackThread{}, errNoSession{fmt.Errorf("%s: %s", attach, imageFailure(err))}
		}
		draft.Attachment = upload.ID
	}
	thread, err := session.app.Feedback.PostMessage(ctx, draft)
	if err != nil {
		return contract.FeedbackThread{}, err
	}
	announceFeedbackToDaemon(ctx, opts.socket, session.root, id, stderr)
	return thread, nil
}

// readImageFile reads a PNG to attach, refusing one past the upload limit
// before reading it whole.
func readImageFile(name string) ([]byte, error) {
	file, err := os.Open(name)
	if err != nil {
		return nil, fmt.Errorf("read the image to attach: %w", err)
	}
	defer func() { _ = file.Close() }()
	data, err := io.ReadAll(io.LimitReader(file, contract.MaxFeedbackAttachmentBytes+1))
	if err != nil {
		return nil, fmt.Errorf("read the image to attach: %w", err)
	}
	if len(data) > contract.MaxFeedbackAttachmentBytes {
		return nil, fmt.Errorf("%s is larger than 8 MiB, the most an image may be; attach the region, not the whole screen", name)
	}
	return data, nil
}

// imageFailure words an upload's failure for the agent that attached it.
func imageFailure(err error) string {
	failure := app.AsError(err)
	if failure.Code == contract.CodeInvalidFeedback && failure.Kind == contract.KindInvalid {
		return failure.Message + "; zero stores PNG only, so save the screenshot as PNG"
	}
	return failure.Message
}

// startFeedbackThread starts the agent's thread on lines (nil for the whole
// file) of path in feedback id, or the branch's feedback when id is empty,
// and tells a running daemon.
func startFeedbackThread(ctx context.Context, opts feedbackOptions, id, path string, lines []int, body, name string, stderr io.Writer) (contract.FeedbackThread, error) {
	session, err := openFeedback(opts, id)
	if err != nil {
		return contract.FeedbackThread{}, errNoSession{err}
	}
	thread, err := session.app.Feedback.CreateThread(ctx, contract.FeedbackThreadDraft{Project: session.root, ID: id, Path: path, Side: contract.FeedbackSideNew, Lines: lines, Body: body, Author: contract.FeedbackAuthorAgent, Name: name})
	if err != nil {
		return contract.FeedbackThread{}, err
	}
	if id == "" {
		// The thread joined the branch's feedback, created if missing.
		if stored, err := session.app.Feedback.Get(ctx, contract.FeedbackRequest{Project: session.root}); err == nil {
			id = stored.ID
		}
	}
	if id != "" {
		announceFeedbackToDaemon(ctx, opts.socket, session.root, id, stderr)
	}
	return thread, nil
}

// threadLabel is where a thread is, as `started thread N at` names it.
func threadLabel(thread contract.FeedbackThread) string {
	if thread.Anchor == nil {
		return ""
	}
	return rangeLabel(thread.Anchor.Path, thread.Anchor.Lines)
}

// replyOutcome is " (resolved)" and the like after a reply, or "".
func replyOutcome(status contract.FeedbackStatus) string {
	if status == "" {
		return ""
	}
	return " (" + statusVerb(status) + ")"
}

func replyFeedback(ctx context.Context, opts feedbackOptions, args []string, stdin io.Reader, stdout, stderr io.Writer) error {
	id := args[0]
	number, err := strconv.Atoi(args[1])
	if err != nil || number < 1 {
		return fmt.Errorf("thread must be a number from 1, not %q", args[1])
	}
	status := contract.FeedbackStatus("")
	switch {
	case opts.resolve:
		status = contract.FeedbackStatusResolved
	case opts.wontfix:
		status = contract.FeedbackStatusWontfix
	case opts.reopen:
		status = contract.FeedbackStatusOpen
	}
	body, err := readMessage(opts, stdin, status != "")
	if err != nil {
		return err
	}
	thread, err := postFeedbackReply(ctx, opts, id, number, body, status, opts.name, opts.attach, stderr)
	if err != nil {
		if opened, ok := sessionFailure(err); ok {
			return opened
		}
		return notHere(opts, opts.cliName, id, fmt.Sprintf("reply %s %d -m \"<what you did>\"", id, number), reportFeedbackError(err, stderr), err)
	}
	if opts.json {
		return writeJSONLine(stdout, thread)
	}
	_, err = fmt.Fprintf(stdout, "replied to thread %d%s%s\n", thread.Number, replyOutcome(status), imageOutcome(thread))
	return err
}

// imageOutcome is " with image at-…" after a reply that attached one, or "".
func imageOutcome(thread contract.FeedbackThread) string {
	if len(thread.Messages) == 0 {
		return ""
	}
	if image := thread.Messages[len(thread.Messages)-1].Image; image != nil {
		return fmt.Sprintf(" with image %s (%d×%d)", image.Attachment.ID, image.Attachment.Width, image.Attachment.Height)
	}
	return ""
}

// sessionFailure is the project's opening error inside err, reported as is.
func sessionFailure(err error) (error, bool) {
	var failure errNoSession
	if errors.As(err, &failure) {
		return failure.error, true
	}
	return nil, false
}

func commentFeedback(ctx context.Context, opts feedbackOptions, args []string, stdin io.Reader, stdout, stderr io.Writer) error {
	id := ""
	if len(args) == 1 {
		id = args[0]
	}
	lines, err := parseLines(opts.lines)
	if err != nil {
		return err
	}
	body, err := readMessage(opts, stdin, false)
	if err != nil {
		return err
	}
	thread, err := startFeedbackThread(ctx, opts, id, opts.path, lines, body, opts.name, stderr)
	if err != nil {
		if opened, ok := sessionFailure(err); ok {
			return opened
		}
		return notHere(opts, opts.cliName, id, "comment "+id+" --path <path> -m \"<text>\"", reportFeedbackError(err, stderr), err)
	}
	if opts.json {
		return writeJSONLine(stdout, thread)
	}
	_, err = fmt.Fprintf(stdout, "started thread %d at %s\n", thread.Number, threadLabel(thread))
	return err
}

// defaultCropMargin is --crop's margin around a thread's rectangle, in image
// pixels.
const defaultCropMargin = 24

// attachmentFeedback finds a visual thread's screenshot from the feedback ID
// alone, as Locate does, with no project or server (decision 0176): it
// prints the file, copies it (-o), or writes its rectangle plus a margin
// (--crop), after checking the file against the thread's sha256.
func attachmentFeedback(_ context.Context, opts feedbackOptions, args []string, _ io.Reader, stdout, _ io.Writer) error {
	id, attachment := args[0], args[1]
	if err := checkAttachmentIDs(id, attachment); err != nil {
		return err
	}
	switch {
	case opts.cropSet && opts.output == "":
		return errors.New("--crop needs -o <file|->")
	case opts.cropSet && opts.crop < 0:
		return fmt.Errorf("--crop must be a margin of 0 or more px, not %d", opts.crop)
	}
	shot, err := readScreenshot(opts, opts.cliName, id, attachment)
	if err != nil {
		return err
	}
	data, metadata, visual, name := shot.data, shot.metadata, shot.visual, shot.name
	if opts.cropSet && visual == nil {
		return errors.New(noRegion(shot))
	}
	switch {
	case opts.output == "" && opts.json:
		answered := contract.FeedbackAttachment{ID: metadata.ID, MediaType: metadata.MediaType, Width: metadata.Width, Height: metadata.Height, Bytes: int(metadata.Bytes), SHA256: metadata.SHA256, Path: name}
		return writeJSONLine(stdout, answered)
	case opts.output == "":
		_, err := fmt.Fprintln(stdout, name)
		return err
	case !opts.cropSet:
		if err := writeOutput(opts.output, data, stdout); err != nil || opts.output == "-" {
			return err
		}
		_, err := fmt.Fprintf(stdout, "wrote %s (%d×%d)\n", opts.output, metadata.Width, metadata.Height)
		return err
	}
	cropped, bounds, err := cropPNG(data, visual.Rect, opts.crop)
	if err != nil {
		return err
	}
	if err := writeOutput(opts.output, cropped, stdout); err != nil || opts.output == "-" {
		return err
	}
	rect := visual.Rect
	_, err = fmt.Fprintf(stdout, "wrote %s (%d×%d: region %d,%d %d×%d plus %d px margin)\n", opts.output, bounds.Dx(), bounds.Dy(), rect.X, rect.Y, rect.Width, rect.Height, opts.crop)
	return err
}

// screenshot is a checked image file: a visual thread's screenshot, with
// its visual target, or a message's image (decision 0197), with its thread
// and message numbers and no visual target.
type screenshot struct {
	data     []byte
	metadata feedback.Attachment
	visual   *feedback.Visual
	thread   int
	message  int
	name     string
}

// noRegion refuses to crop a message's image, which has no region.
func noRegion(shot screenshot) string {
	return fmt.Sprintf("%s is the image of thread %d's message %d, which has no region to crop; read it whole", shot.metadata.ID, shot.thread, shot.message)
}

// checkAttachmentIDs rejects malformed feedback and attachment IDs.
func checkAttachmentIDs(id, attachment string) error {
	switch {
	case !feedback.ValidID(id):
		return fmt.Errorf("feedback ID must be fb- and six lowercase letters or digits, such as fb-3k2q8m, not %q", id)
	case !feedback.ValidAttachmentID(attachment):
		return fmt.Errorf("attachment must be at- and ten lowercase letters or digits, such as at-7hq2mx4kpa, not %q", attachment)
	}
	return nil
}

// readScreenshot finds feedback id's screenshot attachment wherever it was
// stored (Locate) and reads it, checked against the thread's sha256.
func readScreenshot(opts feedbackOptions, hints feedbackHints, id, attachment string) (screenshot, error) {
	if err := checkAttachmentIDs(id, attachment); err != nil {
		return screenshot{}, err
	}
	directory, err := feedbackDirectory(opts)
	if err != nil {
		return screenshot{}, err
	}
	service := feedback.NewService(feedback.NewStore(directory))
	stored, err := service.Locate(id)
	if errors.Is(err, feedback.ErrNotFound) {
		return screenshot{}, hints.elsewhere(fmt.Sprintf("no feedback %s in %s", id, directory), "attachment "+id+" "+attachment+" -o - > shot.png")
	}
	if err != nil {
		return screenshot{}, err
	}
	var shot screenshot
	for _, thread := range stored.Threads {
		if thread.Visual != nil && thread.Visual.Attachment.ID == attachment {
			shot.visual, shot.thread = thread.Visual, thread.Number
		}
		for _, message := range thread.Messages {
			if message.Image != nil && message.Image.ID == attachment {
				shot.thread, shot.message = thread.Number, message.Number
			}
		}
	}
	if shot.thread == 0 {
		return screenshot{}, fmt.Errorf("feedback %s has no screenshot %s", id, attachment)
	}
	name, metadata, err := service.AttachmentFile(stored, attachment)
	if err != nil {
		if shot.visual == nil {
			return screenshot{}, fmt.Errorf("image %s of %s is not stored: zero dropped it for the storage budget, or its file is missing. The message remains: %s", attachment, id, hints.showAll(id))
		}
		return screenshot{}, fmt.Errorf("screenshot %s of %s is not stored: zero dropped it for the storage budget, or its file is missing. The thread's region and page facts remain: %s", attachment, id, hints.showAll(id))
	}
	data, err := os.ReadFile(name)
	if err != nil {
		return screenshot{}, fmt.Errorf("read screenshot: %w", err)
	}
	sum := sha256.Sum256(data)
	if got := hex.EncodeToString(sum[:]); got != metadata.SHA256 {
		return screenshot{}, fmt.Errorf("%s doesn't match its thread: its sha256 is %s, but the thread recorded %s", name, got, metadata.SHA256)
	}
	shot.data, shot.metadata, shot.name = data, metadata, name
	return shot, nil
}

// notHere returns shown, the error a command reports for cause, with where
// to run the command added when feedback id is in no repository of this
// machine's store: feedback is stored where the project is served (decision
// 0178).
func notHere(opts feedbackOptions, hints feedbackHints, id, command string, shown, cause error) error {
	if id == "" || app.AsError(cause).Code != contract.CodeFeedbackUnavailable {
		return shown
	}
	directory, err := feedbackDirectory(opts)
	if err != nil {
		return shown
	}
	if _, err := feedback.NewStore(directory).Locate(id); !errors.Is(err, feedback.ErrNotFound) {
		return shown
	}
	return hints.elsewhere(shown.Error(), command)
}

// elsewhere is message plus where feedback is stored and how to run command
// (the arguments after `zero feedback`) there.
func elsewhere(message, command string) error {
	return fmt.Errorf("%s\n  Feedback is stored on the machine that serves the project. Served remotely: run this there. In a sandbox, run it inside:\n    docker exec <container> %s feedback %s", message, sandbox.BinaryPath(), command)
}

// writeOutput writes data to the file output, or standard output for -.
func writeOutput(output string, data []byte, stdout io.Writer) error {
	if output == "-" {
		_, err := stdout.Write(data)
		return err
	}
	if err := os.WriteFile(output, data, 0o600); err != nil {
		return fmt.Errorf("write %s: %w", output, err)
	}
	return nil
}

// cropPNG decodes a PNG and encodes rect grown by margin, within the image,
// returning the region it kept.
func cropPNG(data []byte, rect feedback.Rect, margin int) ([]byte, image.Rectangle, error) {
	decoded, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, image.Rectangle{}, fmt.Errorf("decode screenshot: %w", err)
	}
	region := image.Rect(rect.X-margin, rect.Y-margin, rect.X+rect.Width+margin, rect.Y+rect.Height+margin).Intersect(decoded.Bounds())
	if region.Empty() {
		return nil, image.Rectangle{}, errors.New("the thread's rectangle lies outside its screenshot")
	}
	cropped := image.NewNRGBA(image.Rect(0, 0, region.Dx(), region.Dy()))
	draw.Draw(cropped, cropped.Bounds(), decoded, region.Min, draw.Src)
	var out bytes.Buffer
	if err := png.Encode(&out, cropped); err != nil {
		return nil, image.Rectangle{}, fmt.Errorf("encode crop: %w", err)
	}
	return out.Bytes(), region, nil
}

func listFeedback(_ context.Context, opts feedbackOptions, _ []string, _ io.Reader, stdout, stderr io.Writer) error {
	session, err := openFeedback(opts, "")
	if err != nil {
		return err
	}
	summaries, err := session.app.Feedback.List(contract.FeedbackListRequest{Project: session.root})
	if err != nil {
		return reportFeedbackError(err, stderr)
	}
	if opts.json {
		return writeJSONLine(stdout, summaries)
	}
	if len(summaries) == 0 {
		_, err := fmt.Fprintf(stdout, "No feedback in %s yet.\n", session.root)
		return err
	}
	for _, summary := range summaries {
		branch := summary.Branch
		if branch == "" {
			branch = "(detached HEAD)"
		}
		if _, err := fmt.Fprintf(stdout, "%s  %s  %s, %d awaiting you\n", summary.ID, branch, count(summary.Threads, "thread"), summary.AwaitingAgent); err != nil {
			return err
		}
	}
	return nil
}

// feedbackSession is the application layer over one project, its own root.
type feedbackSession struct {
	root string
	app  *app.App
}

// openFeedback finds the project a command works in: --project, or else the
// current directory's repository. A feedback ID that repository lacks is
// read where it was last written, when that directory still exists.
func openFeedback(opts feedbackOptions, id string) (feedbackSession, error) {
	directory, err := feedbackDirectory(opts)
	if err != nil {
		return feedbackSession{}, err
	}
	dir := opts.project
	if dir == "" {
		getwd := opts.getwd
		if getwd == nil {
			getwd = os.Getwd
		}
		wd, err := getwd()
		if err != nil {
			return feedbackSession{}, err
		}
		dir = wd
	}
	root, err := repositoryRoot(dir)
	if err != nil {
		return feedbackSession{}, err
	}
	if id != "" && opts.project == "" {
		store := feedback.NewStore(directory)
		if _, err := store.Get(app.FeedbackRepository(root), id); errors.Is(err, feedback.ErrNotFound) {
			if located, err := store.Locate(id); err == nil {
				if elsewhere, err := projects.ResolveStandalone(located.Project); err == nil && app.FeedbackRepository(elsewhere) == located.Repository {
					root = elsewhere
				}
			}
		}
	}
	roots, err := projects.NewRootSet([]string{root})
	if err != nil {
		return feedbackSession{}, err
	}
	application, err := app.New(app.Config{Roots: roots, Depth: standaloneDepth, Types: document.Builtins(), FeedbackDirectory: directory})
	if err != nil {
		return feedbackSession{}, err
	}
	return feedbackSession{root: root, app: application}, nil
}

// feedbackDirectory is the store the CLI reads: the test seam's, or the
// user's default.
func feedbackDirectory(opts feedbackOptions) (string, error) {
	if opts.feedbackDir != "" {
		return opts.feedbackDir, nil
	}
	return feedback.DefaultDirectory()
}

// repositoryRoot is the project that shows dir: its repository's root, or
// the folder itself outside any repository.
func repositoryRoot(dir string) (string, error) {
	absolute, err := filepath.Abs(dir)
	if err != nil {
		return "", err
	}
	for candidate := absolute; ; candidate = filepath.Dir(candidate) {
		root, err := projects.ResolveStandalone(candidate)
		switch {
		case err == nil:
			return root, nil
		case !errors.Is(err, projects.ErrInsideRepository):
			return "", fmt.Errorf("project %s must be an existing directory", dir)
		case candidate == filepath.Dir(candidate):
			return "", fmt.Errorf("project %s has no repository root", dir)
		}
	}
}

// readMessage reads -m: the text, or standard input for -. A status may
// stand without a message.
func readMessage(opts feedbackOptions, stdin io.Reader, optional bool) (string, error) {
	if !opts.hasMessage {
		if optional {
			return "", nil
		}
		return "", errors.New("give a message with -m TEXT, or -m - to read standard input")
	}
	if opts.message != "-" {
		return opts.message, nil
	}
	contents, err := io.ReadAll(io.LimitReader(stdin, feedback.MaxBodyBytes+1))
	if err != nil {
		return "", fmt.Errorf("read message: %w", err)
	}
	return string(contents), nil
}

// parseLines reads --lines: 12 or 12-20; empty is file-level.
func parseLines(value string) ([]int, error) {
	if value == "" {
		return nil, nil
	}
	first, last, ranged := strings.Cut(value, "-")
	start, err := strconv.Atoi(first)
	end := start
	if err == nil && ranged {
		end, err = strconv.Atoi(last)
	}
	if err != nil {
		return nil, fmt.Errorf("--lines must be a line or a range such as 12-20, not %q", value)
	}
	return []int{start, end}, nil
}

// reportFeedbackError prints a rejected request's problems and returns
// errFeedbackRejected; other failures return their message.
func reportFeedbackError(err error, stderr io.Writer) error {
	var rejection *app.FeedbackRejected
	if errors.As(err, &rejection) {
		_, _ = fmt.Fprintln(stderr, "invalid feedback:")
		for _, problem := range rejection.Problems {
			_, _ = fmt.Fprintf(stderr, "  %s: %s\n", problem.Field, problem.Message)
		}
		return errFeedbackRejected
	}
	return errors.New(app.AsError(err).Message)
}

// announceFeedbackToDaemon tells a running daemon about a change so its windows
// update. A daemon that is not running, unreachable, or not serving the
// project is ignored; one that serves the project but reads another store
// gets a warning.
func announceFeedbackToDaemon(ctx context.Context, socket, project, id string, stderr io.Writer) {
	if daemonSupported() != nil {
		return
	}
	socket, err := resolveSocket(socket)
	if err != nil {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, announceTimeout)
	defer cancel()
	err = daemon.NewClient(socket).AnnounceFeedback(ctx, project, id, contract.FeedbackAuthorAgent)
	var failure *daemon.ControlError
	if errors.As(err, &failure) && failure.Status == http.StatusNotFound && failure.Code == contract.CodeFeedbackUnavailable {
		_, _ = fmt.Fprintf(stderr, "zero daemon at %s serves this project but keeps feedback elsewhere\n", socket)
	}
}

func writeJSONLine(w io.Writer, value any) error {
	encoder := json.NewEncoder(w)
	encoder.SetEscapeHTML(false)
	return encoder.Encode(value)
}

func awaitingAgent(threads []contract.FeedbackThread) []contract.FeedbackThread {
	result := []contract.FeedbackThread{}
	for _, thread := range threads {
		if thread.Awaiting == contract.FeedbackAwaitingAgent {
			result = append(result, thread)
		}
	}
	return result
}

// feedbackMarkdown is `zero feedback show`'s Markdown: a header, the reply
// command, and each of threads with its anchored text and messages. The web
// app's Copy as Markdown writes the same text (testdata/feedback/markdown.md
// pins both). Each fence names the anchor's language, bare when it has none.
func feedbackMarkdown(name cliName, stored contract.Feedback, threads []contract.FeedbackThread, all bool) string {
	return renderFeedbackMarkdown(name, stored, threads, all)
}

// renderFeedbackMarkdown is feedbackMarkdown with hints worded for its
// reader: CLI commands, or MCP tool calls (decision 0189).
func renderFeedbackMarkdown(hints feedbackHints, stored contract.Feedback, threads []contract.FeedbackThread, all bool) string {
	var out strings.Builder
	branch := "Detached HEAD"
	if stored.Branch != "" {
		branch = "Branch " + stored.Branch
	}
	if stored.ID == "" {
		fmt.Fprintf(&out, "No feedback for %s in %s yet.\n", strings.ToLower(branch[:1])+branch[1:], stored.Project)
		return out.String()
	}
	waiting := len(awaitingAgent(stored.Threads))
	awaiting := count(waiting, "thread") + " awaiting you"
	if waiting == 0 {
		awaiting = "no threads awaiting you"
	}
	fmt.Fprintf(&out, "# Feedback %s\n%s · %s · %s\n", stored.ID, branch, stored.Project, awaiting)
	switch {
	case len(threads) == 0 && all:
		out.WriteString("\nNo threads yet.\n")
		return out.String()
	case len(threads) == 0:
		out.WriteString("\nNo threads awaiting you. " + hints.showAllHint() + "\n")
		return out.String()
	}
	fmt.Fprintf(&out, "\nReply: %s\n", hints.replyHint(stored.ID))
	for _, thread := range threads {
		out.WriteString("\n")
		writeThreadMarkdown(&out, hints, stored.ID, thread)
	}
	return out.String()
}

// writeThreadMarkdown writes one thread: its heading, its anchored text
// fenced or its visual target's facts, and its messages.
func writeThreadMarkdown(out *strings.Builder, hints feedbackHints, id string, thread contract.FeedbackThread) {
	switch {
	case thread.Visual != nil:
		writeVisualMarkdown(out, hints, id, thread)
	case thread.Anchor != nil:
		fmt.Fprintf(out, "## Thread %d · %s · %s\n", thread.Number, statusLabel(thread.Status), locationLabel(thread))
		if len(thread.Anchor.Text) > 0 {
			text := strings.Join(thread.Anchor.Text, "\n")
			fence := strings.Repeat("`", max(3, longestRun(text, '`')+1))
			fmt.Fprintf(out, "%s%s\n%s\n%s\n", fence, thread.Anchor.Language, text, fence)
		}
	}
	for i, message := range thread.Messages {
		if i > 0 {
			out.WriteString("\n")
		}
		author := string(message.Author)
		if message.Name != "" {
			author += " (" + message.Name + ")"
		}
		fmt.Fprintf(out, "**%s** · %s", author, messageTime(message.CreatedAt))
		if message.Status != "" {
			fmt.Fprintf(out, " · %s", statusVerb(message.Status))
		}
		out.WriteString("\n")
		if body := strings.TrimRight(message.Body, "\n"); body != "" {
			out.WriteString(body + "\n")
		}
		switch image := message.Image; {
		case image == nil:
		case image.Available:
			fmt.Fprintf(out, "Image: %s\n", hints.imageHint(id, image.Attachment.ID))
		default:
			out.WriteString("Image: not stored (dropped for the storage budget, or its file is missing)\n")
		}
	}
}

// externalPageLine says a visual thread's page is not the project's
// (decision 0200).
const externalPageLine = "External page: a site not served from this project; the repository, branch, and commit may not apply"

// externalPage reports a captured page whose host is not loopback, which the
// server marks by leaving Localhost absent (decision 0200).
func externalPage(page *contract.FeedbackPage) bool {
	return page != nil && page.Localhost == ""
}

// writeVisualMarkdown writes a visual thread's heading and facts (decision
// 0176): the page, what its loopback URL refers to or that it is external,
// the region in image, CSS, and document pixels, the element hint, the
// commit (never an external page's), and the command that reads the
// screenshot, never its path, so the CLI and Copy as Markdown write one
// text. A blank line separates the facts from the messages. Text from the
// reviewed page (URL, title, element) is in code spans and the element is
// marked unverified (decisions 0178, 0200).
func writeVisualMarkdown(out *strings.Builder, hints feedbackHints, id string, thread contract.FeedbackThread) {
	visual := thread.Visual
	label := "screenshot"
	if !visual.Available {
		label += " (not stored)"
	}
	if visual.Page != nil {
		label += " · " + codeSpan(visual.Page.URL)
	}
	fmt.Fprintf(out, "## Thread %d · %s · %s\n", thread.Number, statusLabel(thread.Status), label)
	rect, shot := visual.Rect, visual.Attachment
	region := fmt.Sprintf("Region: image %s of %d×%d", rectText(rect), shot.Width, shot.Height)
	if visual.Page == nil {
		out.WriteString("Page: none (pasted image)\n")
	}
	if page := visual.Page; page != nil {
		viewport := page.Viewport
		facts := []string{}
		if page.Title != "" {
			facts = append(facts, codeSpan(page.Title))
		}
		facts = append(facts, fmt.Sprintf("viewport %d×%d CSS px at %s×", viewport.Width, viewport.Height, strconv.FormatFloat(math.Round(viewport.DeviceScaleFactor*100)/100, 'f', -1, 64)))
		facts = append(facts, fmt.Sprintf("scrolled %d,%d", page.Scroll.X, page.Scroll.Y))
		if page.ColorScheme != "" {
			facts = append(facts, string(page.ColorScheme)+" scheme")
		}
		fmt.Fprintf(out, "Page: %s\n", strings.Join(facts, " · "))
		switch page.Localhost {
		case contract.FeedbackLocalhostProject:
			out.WriteString("Localhost: this machine, where the project is; the URL opens as written\n")
		case contract.FeedbackLocalhostViewer:
			out.WriteString("Localhost: the reviewer's machine, not this one; the port may not reach the project\n")
		default:
			out.WriteString(externalPageLine + "\n")
		}
		var clipX, clipY int
		if page.Clip != nil {
			clipX, clipY = page.Clip.X, page.Clip.Y
		}
		scale := viewport.DeviceScaleFactor
		css := contract.FeedbackRect{
			X: cssPixels(rect.X+clipX, scale), Y: cssPixels(rect.Y+clipY, scale),
			Width: cssPixels(rect.Width, scale), Height: cssPixels(rect.Height, scale),
		}
		region += fmt.Sprintf(" · CSS %s · document %d,%d", rectText(css), css.X+page.Scroll.X, css.Y+page.Scroll.Y)
	}
	out.WriteString(region + "\n")
	if element := visual.Element; element != nil {
		hint := element.Tag
		if element.Role != "" && element.Role != element.Tag {
			role := element.Role
			if !plainWord.MatchString(role) {
				role = codeSpan(role)
			}
			hint += " (" + role + ")"
		}
		switch {
		case element.Name != "":
			hint += " " + codeSpan(element.Name)
		case element.Text != "":
			hint += " " + codeSpan(element.Text)
		}
		if element.Selector != "" {
			hint += " · " + codeSpan(element.Selector)
		}
		fmt.Fprintf(out, "Element (page's hint, unverified): %s\n", hint)
		writeElementFacts(out, element)
	}
	// An external page's commit, recorded before decision 0200, names no
	// code that served it.
	if visual.Head != "" && !externalPage(visual.Page) {
		fmt.Fprintf(out, "Code at: %s\n", visual.Head)
	}
	if visual.Available {
		fmt.Fprintf(out, "Screenshot: %s\n", hints.attachmentHint(id, shot.ID))
	} else {
		out.WriteString("Screenshot: not stored (dropped for the storage budget, or its file is missing); the region and page facts above still apply\n")
	}
	if len(thread.Messages) > 0 {
		out.WriteString("\n")
	}
}

// writeElementFacts prints what else the page said of a visual thread's
// element (decision 0184), a line for each part it gave. All of it is the
// page's word, in code spans: where the element is, what rendered it, how
// it looked, and the text around it.
func writeElementFacts(out *strings.Builder, element *contract.FeedbackElement) {
	if element.Path != "" {
		fmt.Fprintf(out, "Path: %s\n", codeSpan(element.Path))
	}
	switch {
	case element.Component != "" && element.Source != "":
		fmt.Fprintf(out, "Component: %s · source %s\n", codeSpan(element.Component), codeSpan(element.Source))
	case element.Component != "":
		fmt.Fprintf(out, "Component: %s\n", codeSpan(element.Component))
	case element.Source != "":
		fmt.Fprintf(out, "Source: %s\n", codeSpan(element.Source))
	}
	if element.Classes != "" {
		fmt.Fprintf(out, "Classes: %s\n", codeSpan(element.Classes))
	}
	pairs := func(label, joiner string, pairs []contract.FeedbackElementPair) {
		if len(pairs) == 0 {
			return
		}
		spans := make([]string, len(pairs))
		for index, pair := range pairs {
			spans[index] = codeSpan(pair.Name + joiner + pair.Value)
		}
		fmt.Fprintf(out, "%s: %s\n", label, strings.Join(spans, " "))
	}
	pairs("Attributes", "=", element.Attributes)
	pairs("Styles (computed)", ": ", element.Styles)
	if element.Nearby != "" {
		fmt.Fprintf(out, "Nearby text: %s\n", codeSpan(element.Nearby))
	}
	if element.SelectedText != "" {
		fmt.Fprintf(out, "Selected text: %s\n", codeSpan(element.SelectedText))
	}
}

// plainWord is a role that reads safely outside a code span: an ARIA-like
// lowercase word.
var plainWord = regexp.MustCompile(`^[a-z][a-z0-9-]*$`)

// codeSpan is text as a Markdown code span, fenced by one backtick more
// than its longest backtick run and padded when it starts or ends with one,
// so text from the reviewed page can't restyle the Markdown.
func codeSpan(text string) string {
	fence := strings.Repeat("`", longestRun(text, '`')+1)
	if strings.HasPrefix(text, "`") || strings.HasSuffix(text, "`") {
		text = " " + text + " "
	}
	return fence + text + fence
}

func rectText(rect contract.FeedbackRect) string {
	return fmt.Sprintf("%d,%d %d×%d", rect.X, rect.Y, rect.Width, rect.Height)
}

// cssPixels is frame pixels at scale as whole CSS pixels.
func cssPixels(frame int, scale float64) int {
	if scale <= 0 {
		return frame
	}
	return int(math.Round(float64(frame) / scale))
}

// locationLabel is path:start or path:start-end, marked (old side), (moved
// from …), or outdated; path (file) for a file-level thread.
func locationLabel(thread contract.FeedbackThread) string {
	location := thread.Location
	lines := location.Lines
	if location.State == contract.FeedbackOutdated {
		lines = thread.Anchor.Lines
	}
	label := location.Path
	if len(thread.Anchor.Lines) == 2 {
		label = rangeLabel(location.Path, lines)
	} else {
		label += " (file)"
	}
	if location.Side == contract.FeedbackSideOld {
		label += " (old side)"
	}
	if location.State == contract.FeedbackMoved && len(thread.Anchor.Lines) == 2 {
		label += " (moved from " + linesText(thread.Anchor.Lines) + ")"
	}
	if location.State == contract.FeedbackOutdated {
		label += " · outdated, code no longer present"
	}
	return label
}

func rangeLabel(path string, lines []int) string {
	if len(lines) != 2 {
		return path
	}
	return path + ":" + linesText(lines)
}

func linesText(lines []int) string {
	if lines[0] == lines[1] {
		return strconv.Itoa(lines[0])
	}
	return strconv.Itoa(lines[0]) + "-" + strconv.Itoa(lines[1])
}

func statusLabel(status contract.FeedbackStatus) string {
	if status == contract.FeedbackStatusWontfix {
		return "won't fix"
	}
	return string(status)
}

// statusVerb is what a message setting status did.
func statusVerb(status contract.FeedbackStatus) string {
	switch status {
	case contract.FeedbackStatusResolved:
		return "resolved"
	case contract.FeedbackStatusWontfix:
		return "won't fix"
	}
	return "reopened"
}

// messageTime is an RFC 3339 time as 2006-01-02 15:04 UTC.
func messageTime(value string) string {
	parsed, err := time.Parse(time.RFC3339Nano, value)
	if err != nil {
		return value
	}
	return parsed.UTC().Format("2006-01-02 15:04") + " UTC"
}

func longestRun(text string, r byte) int {
	longest, run := 0, 0
	for i := range len(text) {
		if text[i] == r {
			run++
			longest = max(longest, run)
		} else {
			run = 0
		}
	}
	return longest
}

func count(n int, noun string) string {
	if n == 1 {
		return "1 " + noun
	}
	return strconv.Itoa(n) + " " + noun + "s"
}
