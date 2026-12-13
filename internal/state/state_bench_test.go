package state

import (
	"testing"
	"time"
)

func benchMachine() *Machine {
	now := time.Date(2026, 11, 20, 18, 0, 0, 0, time.UTC)
	m := New(func() time.Time { return now })
	squad := make([]SquadPlayer, 12)
	for i := range squad {
		squad[i] = SquadPlayer{Number: "12", Name: "Jogador Exemplo", PhotoURL: "/media/pl-1.jpg"}
	}
	others := make([]Sponsor, 6)
	for i := range others {
		others[i] = Sponsor{URL: "/media/sp-1.png", Name: "Apoiante"}
	}
	m.SetGame(Game{
		Group:       &Group{ID: "senior-m", Name: "Sénior M", Coach: "Treinador"},
		Home:        Team{Name: "Clube Exemplo", Short: "CEX", Color: "#2F4B7C", Initials: "CEX"},
		Away:        Team{Name: "Visitante Basket", Short: "VIS", Color: "#B4410C", Initials: "VIS"},
		Sport:       "basketball",
		SportLabel:  "BASKET",
		Squad:       squad,
		Sponsors:    Sponsors{Principal: &Sponsor{URL: "/media/sp-0.png", Name: "Principal"}, Others: others},
		Theme:       map[string]string{"red": "#2F4B7C", "navy": "#1C1A17", "tone": "mid"},
		Overlay:     Overlay{Style: "classico", BugPosition: "top-left", LowerThird: "left", Margin: 64, Scale: 100},
		Competition: "Campeonato Nacional",
		Venue:       "Pavilhão Municipal",
	}, true)
	return m
}

func BenchmarkMachineApplyConsole(b *testing.B) {
	m := benchMachine()
	vals := map[string]string{
		"sport":      "basketball",
		"clock":      "07:45",
		"home":       "62",
		"away":       "58",
		"period":     "3",
		"home_fouls": "3",
		"away_fouls": "4",
		"shot_clock": "14",
		"box_type":   "Pro",
	}
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		m.ApplyConsole(vals)
	}
}

func BenchmarkMachineTick(b *testing.B) {
	m := benchMachine()
	m.ApplyConsole(map[string]string{"sport": "basketball", "clock": "07:45", "home": "62", "away": "58", "period": "3"})
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		m.Tick()
	}
}

func BenchmarkMachineJSON(b *testing.B) {
	m := benchMachine()
	m.ApplyConsole(map[string]string{"sport": "basketball", "clock": "07:45", "home": "62", "away": "58", "period": "3"})
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		_ = m.JSON()
	}
}

func BenchmarkMachineUpdateAndBroadcast4Clients(b *testing.B) {
	m := benchMachine()
	vals := map[string]string{
		"sport": "basketball", "clock": "07:45", "home": "62", "away": "58", "period": "3", "shot_clock": "14",
	}
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		m.ApplyConsole(vals)
		for range 4 {
			_ = m.JSON()
		}
	}
}

func BenchmarkClockText(b *testing.B) {
	b.ReportAllocs()
	for i := range b.N {
		_ = ClockText(i % 6000)
	}
}
