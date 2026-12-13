package web

import (
	"net/http/httptest"
	"testing"

	assets "github.com/kauredo/hallstream/web"
)

func benchServer(b *testing.B) *Server {
	b.Helper()
	t := &testing.T{}
	s := newServerFiles(t, assets.FS)
	return s
}

func BenchmarkAPIState(b *testing.B) {
	s := benchServer(b)
	req := localGet("/api/state")
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		w := httptest.NewRecorder()
		s.ServeHTTP(w, req)
	}
}

func BenchmarkAPIStatus(b *testing.B) {
	s := benchServer(b)
	req := localGet("/api/status")
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		w := httptest.NewRecorder()
		s.ServeHTTP(w, req)
	}
}

func BenchmarkI18nJS(b *testing.B) {
	s := benchServer(b)
	req := localGet("/i18n.js")
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		w := httptest.NewRecorder()
		s.ServeHTTP(w, req)
	}
}

func BenchmarkSyncGame(b *testing.B) {
	s := benchServer(b)
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		s.SyncGame()
	}
}

func BenchmarkStaticOverlayJS(b *testing.B) {
	s := benchServer(b)
	req := localGet("/overlay/overlay.js")
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		w := httptest.NewRecorder()
		s.ServeHTTP(w, req)
	}
}

func BenchmarkStaticOverlayJS304(b *testing.B) {
	s := benchServer(b)
	w0 := httptest.NewRecorder()
	s.ServeHTTP(w0, localGet("/overlay/overlay.js"))
	req := localGet("/overlay/overlay.js")
	req.Header.Set("If-None-Match", w0.Header().Get("ETag"))
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		w := httptest.NewRecorder()
		s.ServeHTTP(w, req)
	}
}

func BenchmarkStaticOverlayJSGzip(b *testing.B) {
	s := benchServer(b)
	req := localGet("/overlay/overlay.js")
	req.Header.Set("Accept-Encoding", "gzip")
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		w := httptest.NewRecorder()
		s.ServeHTTP(w, req)
	}
}

func BenchmarkI18nJS304(b *testing.B) {
	s := benchServer(b)
	w0 := httptest.NewRecorder()
	s.ServeHTTP(w0, localGet("/i18n.js"))
	req := localGet("/i18n.js")
	req.Header.Set("If-None-Match", w0.Header().Get("ETag"))
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		w := httptest.NewRecorder()
		s.ServeHTTP(w, req)
	}
}
