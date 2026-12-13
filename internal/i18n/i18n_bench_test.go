package i18n

import "testing"

func BenchmarkLanguages(b *testing.B) {
	b.ReportAllocs()
	for range b.N {
		_ = Languages()
	}
}

func BenchmarkTWithArgs(b *testing.B) {
	b.ReportAllocs()
	for range b.N {
		_ = T("log.ja_aberto", "porta", 8765)
	}
}
