# Invented rules for the scenario fixtures: no book, no campaign.
package "invented.scenario" { system "rt2" }

register status { "Rattled" }

ship "Baseline" { on ship_build.BASE then set shields = 0; set morale = 100; set population = 100 }
ship "Steady Hands" { on ship_build.MODIFIERS then modify loss("morale") -1 min 1 }

ship "Breach" {
  on ship_change.AFTER
  when change.is("integrity") then lose population change.amount; lose morale change.amount
}
ship "Nerves" { on ship_change.AFTER when crossed_below("morale", 90) then apply_status "Rattled" duration 2 }
ship "Embers" { on upkeep.ROUND_END when has_condition("Rattled") then lose morale 1d5 }
