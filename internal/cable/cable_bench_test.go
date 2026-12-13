package cable

import "testing"

func BenchmarkDaktronicsSplit(b *testing.B) {
	d := NewDaktronics()
	in := append(dakFrame(0, " 9:59"), dakFrame(107, "  52  48")...)
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		_, _ = d.Split(in)
	}
}

func BenchmarkDaktronicsDecodeBasketball(b *testing.B) {
	d := NewDaktronics()
	f := dakFrame(0, " 9:59")
	d.Decode(dakFrame(107, "  52  48"), "basketball", map[string]string{})
	d.Decode(dakFrame(141, " 3"), "basketball", map[string]string{})
	d.Decode(dakFrame(200, "   00:14"), "basketball", map[string]string{})
	d.Decode(dakFrame(235, " 4 5"), "basketball", map[string]string{})
	vals := map[string]string{}
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		d.Decode(f, "basketball", vals)
	}
}

func BenchmarkBodetSplit(b *testing.B) {
	p := &Bodet{}
	var in []byte
	for _, m := range []string{"18\x805165413  2 ", "305 12 18 ", "315 3 5 071", "50\x90" + "45"} {
		in = append(in, bodetFrame(m)...)
	}
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		_, _ = p.Split(in)
	}
}

func BenchmarkBodetDecodeBasketball(b *testing.B) {
	p := &Bodet{}
	frames := [][]byte{
		bodetFrame("18\x805165413  2 "),
		bodetFrame("305104118"),
		bodetFrame("315 3 5 071"),
		bodetFrame("50\x90" + "45"),
	}
	vals := map[string]string{}
	b.ReportAllocs()
	b.ResetTimer()
	for i := range b.N {
		p.Decode(frames[i%len(frames)], "basketball", vals)
	}
}
