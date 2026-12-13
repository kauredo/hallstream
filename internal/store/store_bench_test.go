package store

import (
	"fmt"
	"testing"
)

func benchStore(b *testing.B) (*Store, string) {
	b.Helper()
	st, err := Open(b.TempDir())
	if err != nil {
		b.Fatal(err)
	}
	var gid string
	for gi := range 6 {
		g, err := st.AddGroup(fmt.Sprintf("Sub %d Masculino", 12+gi*2))
		if err != nil {
			b.Fatal(err)
		}
		if gi == 0 {
			gid = g.ID
		}
		_, err = st.UpdateGroup(g.ID, func(grp *Group) error {
			for pi := range 15 {
				id := int64(gi*100 + pi + 1)
				name := fmt.Sprintf("Jogador %d", pi+1)
				grp.Players = append(grp.Players, Player{
					ID: fmt.Sprintf("p%d", pi+1), DisplayName: name, Number: fmt.Sprintf("%d", pi+4),
					FPBPlayerID: &id, FPBName: &name, PhotoURL: fmt.Sprintf("/media/pl-%d.jpg", pi+1),
				})
			}
			for si := range 4 {
				grp.Sponsors = append(grp.Sponsors, Sponsor{
					ID: fmt.Sprintf("s%d", si), Name: fmt.Sprintf("Apoiante %d", si), URL: fmt.Sprintf("/media/sp-%d.png", si), Principal: si == 0,
				})
			}
			return nil
		})
		if err != nil {
			b.Fatal(err)
		}
	}
	squad := make([]SquadEntry, 12)
	for i := range squad {
		squad[i] = SquadEntry{PlayerID: fmt.Sprintf("p%d", i+1), Number: fmt.Sprintf("%d", i+4)}
	}
	gameID := int64(555)
	if err := st.SaveGame(Game{
		GroupID: gid, FPBGameID: &gameID,
		Away:        Opponent{Name: "Visitante Basket", Short: "VIS", Color: "#B4410C"},
		Competition: "Campeonato Nacional", Venue: "Pavilhão Municipal", Squad: squad,
	}); err != nil {
		b.Fatal(err)
	}
	return st, gid
}

func BenchmarkStoreGame(b *testing.B) {
	st, _ := benchStore(b)
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		_ = st.Game()
	}
}

func BenchmarkStoreGroups(b *testing.B) {
	st, _ := benchStore(b)
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		_ = st.Groups()
	}
}

func BenchmarkStoreGroup(b *testing.B) {
	st, gid := benchStore(b)
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		_, _ = st.Group(gid)
	}
}

func BenchmarkStoreGameSport(b *testing.B) {
	st, _ := benchStore(b)
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		_ = st.GameSport()
	}
}

func BenchmarkStorePromo(b *testing.B) {
	st, _ := benchStore(b)
	_, _ = st.UpdatePromo(func(p *Promo) error {
		for i := range 5 {
			p.Clips = append(p.Clips, Clip{ID: fmt.Sprintf("c%d", i), Name: "Clip", File: "01234567.mp4", Duration: 15})
		}
		return nil
	})
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		_ = st.Promo()
	}
}
