package ble

import (
	"io"
	"testing"
	"time"
)

func BenchmarkDecodeBasketball(b *testing.B) {
	f := frame(0, []byte("3"), 1, []byte("0745"), 5, []byte{82, 79}, 7, []byte("3"),
		9, []byte{4, 2}, 15, []byte("14"))
	state := map[string]string{}
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		Decode(f, state)
	}
}

func BenchmarkDecodeBasketballTenths(b *testing.B) {
	f := frame(0, []byte("3"), 1, []byte(" 94 "), 5, []byte{102, 98}, 7, []byte("4"),
		9, []byte{5, 4}, 15, []byte{'3', '2' + 16})
	state := map[string]string{}
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		Decode(f, state)
	}
}

func BenchmarkDecodeTeamName(b *testing.B) {
	f := frame(0, []byte("w"), 1, utf16be("MONTEALTO  "))
	state := map[string]string{}
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		Decode(f, state)
	}
}

func BenchmarkRecorderOffer(b *testing.B) {
	rec := &Recorder{
		Dir:   b.TempDir(),
		App:   "bench",
		Slots: 64,
		Create: func(string) (io.WriteCloser, error) {
			return nopWriteCloser{io.Discard}, nil
		},
	}
	f := frame(0, []byte("3"), 1, []byte("0745"), 5, []byte{82, 79}, 7, []byte("3"),
		9, []byte{4, 2}, 15, []byte("14"))
	s := &session{
		ch:      make(chan []byte, 1),
		quit:    make(chan struct{}),
		done:    make(chan struct{}),
		started: time.Now(),
	}
	rec.cur.Store(s)
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		rec.Offer(f)
		select {
		case <-s.ch:
		default:
		}
	}
}

type nopWriteCloser struct{ io.Writer }

func (nopWriteCloser) Close() error { return nil }
