package server

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"mime"
	"net/http"

	"time"

	khttp "github.com/go-kratos/kratos/v2/transport/http"
)

const requestIDHeader = "X-Request-Id"

type requestIDKey struct{}

type apiError struct {
	status  int
	code    string
	message string
}

func (e *apiError) Error() string {
	return e.message
}

// Decode 沿用底座的严格输入限制。
func Decode(ctx khttp.Context, target any) error {
	mediaType, _, err := mime.ParseMediaType(ctx.Header().Get("Content-Type"))
	if err != nil || mediaType != "application/json" {
		return &apiError{http.StatusUnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE", "Content-Type must be application/json"}
	}
	body := http.MaxBytesReader(ctx.Response(), ctx.Request().Body, 16<<10)
	defer body.Close()
	payload, err := io.ReadAll(body)
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		return &apiError{http.StatusRequestEntityTooLarge, "BODY_TOO_LARGE", "Request body exceeds 16 KiB"}
	}
	invalidJSON := &apiError{http.StatusBadRequest, "INVALID_JSON", "Request body must contain a single valid JSON object"}
	payload = bytes.TrimSpace(payload)
	if err != nil || len(payload) == 0 || payload[0] != '{' || !json.Valid(payload) {
		return invalidJSON
	}
	decoder := json.NewDecoder(bytes.NewReader(payload))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil {
		return invalidJSON
	}
	return nil
}

func writeError(w http.ResponseWriter, r *http.Request, err *apiError) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(err.status)
	_ = json.NewEncoder(w).Encode(struct {
		Code      string `json:"code"`
		Message   string `json:"message"`
		RequestID string `json:"requestId"`
	}{err.code, err.message, requestID(r.Context())})
}

func requestID(ctx context.Context) string {
	id, _ := ctx.Value(requestIDKey{}).(string)
	return id
}

func requestLog(logger *slog.Logger) khttp.FilterFunc {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			start := time.Now()
			id := rand.Text()
			r = r.WithContext(context.WithValue(r.Context(), requestIDKey{}, id))
			w.Header().Set(requestIDHeader, id)
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			recorder := &statusWriter{ResponseWriter: w}
			defer func() {
				if recover() != nil {
					logger.Error("http handler panicked", "request_id", id)
					if recorder.status == 0 {
						writeError(recorder, r, &apiError{http.StatusInternalServerError, "INTERNAL_ERROR", "The request could not be completed"})
					}
				}
				status := recorder.status
				if status == 0 {
					status = http.StatusOK
				}
				logger.Info("http request", "request_id", id, "method", r.Method, "path", r.URL.Path,
					"status", status, "duration_ms", time.Since(start).Milliseconds())
			}()
			next.ServeHTTP(recorder, r)
		})
	}
}

type statusWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusWriter) WriteHeader(status int) {
	if w.status == 0 {
		w.status = status
		w.ResponseWriter.WriteHeader(status)
	}
}

func (w *statusWriter) Write(payload []byte) (int, error) {
	if w.status == 0 {
		w.WriteHeader(http.StatusOK)
	}
	return w.ResponseWriter.Write(payload)
}

func (w *statusWriter) Unwrap() http.ResponseWriter {
	return w.ResponseWriter
}
