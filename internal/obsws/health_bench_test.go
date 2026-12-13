package obsws

import "testing"

func BenchmarkFlatPNGNoisy(b *testing.B) {
	s := pngOf(&testing.T{}, noisy)
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		if _, err := flatPNG(s); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkFlatPNGBlack(b *testing.B) {
	s := pngOf(&testing.T{}, black)
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		if _, err := flatPNG(s); err != nil {
			b.Fatal(err)
		}
	}
}
