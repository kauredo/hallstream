package club

import "testing"

func BenchmarkTheme(b *testing.B) {
	b.ReportAllocs()
	for range b.N {
		_ = Theme("#2F4B7C", "#1C1A17")
	}
}
