(() => {
  // api/lib/dice.mjs
  var MAX_DICE = 100;
  var MAX_SIDES = 1e3;
  var MAX_ROLLS = 1e4;
  var d = (sides, rng = Math.random, label = "") => Math.floor(rng(sides, label) * sides) + 1;
  function seededRng(seed) {
    if (!Number.isFinite(seed)) throw new Error("seed must be a finite number");
    let a = seed >>> 0;
    return () => {
      a = a + 1831565813 >>> 0;
      let t = a;
      t = Math.imul(t ^ t >>> 15, t | 1);
      t ^= t + Math.imul(t ^ t >>> 7, t | 61);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  var isBlank = (f) => f === null || f === void 0 || f === "";
  function facesByLabel(forced) {
    if (Object.prototype.toString.call(forced) !== "[object Object]") {
      throw new Error(
        `forcedRolls must be an array of die results or an object of results by label (received ${typeof forced})`
      );
    }
    const numeric = Object.keys(forced).find((key) => /^\d+$/.test(key));
    if (numeric !== void 0) {
      throw new Error(`forcedRolls by label cannot use the number '${numeric}' as a label; use an array to force by position`);
    }
    return new Map(Object.entries(forced).map(([label, faces]) => [label, Array.isArray(faces) ? faces : [faces]]));
  }
  function rollScript(forced = [], base = Math.random) {
    forced = forced ?? [];
    const byLabel = Array.isArray(forced) ? null : facesByLabel(forced);
    const rolled = /* @__PURE__ */ new Map();
    const used = /* @__PURE__ */ new Set();
    const trace = [];
    const fn = (sides = 100, label = "") => {
      const index = trace.length;
      if (index >= MAX_ROLLS) throw new Error(`One request cannot roll more than ${MAX_ROLLS} dice`);
      const nth = rolled.get(label) ?? 0;
      rolled.set(label, nth + 1);
      const faces = byLabel ? byLabel.get(label) : forced;
      const at = byLabel ? nth : index;
      const f = faces?.[at];
      const want = !isBlank(f) && Number.isFinite(+f) ? +f : null;
      if (want !== null) used.add(byLabel ? `${at} ${label}` : at);
      const value = want !== null ? Math.min(sides, Math.max(1, Math.floor(want))) : Math.floor(base() * sides) + 1;
      trace.push({ index, sides, label, value, forced: want !== null });
      return (value - 0.5) / sides;
    };
    fn.trace = trace;
    fn.unused = () => byLabel ? [...byLabel].filter(([label, faces]) => faces.some((f, i) => !isBlank(f) && !used.has(`${i} ${label}`))).map(([label]) => label) : [...forced.keys()].filter((i) => !isBlank(forced[i]) && !used.has(i)).map((i) => `#${i}`);
    return fn;
  }
  function parseDamageFormula(formula) {
    const m = /^\s*(\d+)\s*d\s*(\d+)\s*(?:([+-])\s*(\d+))?\s*$/i.exec(String(formula));
    if (!m) return null;
    return {
      count: parseInt(m[1]),
      sides: parseInt(m[2]),
      flat: m[3] ? (m[3] === "-" ? -1 : 1) * parseInt(m[4]) : 0
    };
  }
  var getDegree = (a, b) => Math.floor(a / 10) - Math.floor(b / 10);

  // api/lib/hit-locations.mjs
  function getHitLocationForRoll(roll) {
    const s = String(roll).padStart(2, "0");
    let reversed = parseInt(s[1] + s[0], 10);
    if (reversed === 0) reversed = 100;
    const table = [
      { name: "Head", min: 1, max: 10 },
      { name: "Right Arm", min: 11, max: 20 },
      { name: "Left Arm", min: 21, max: 30 },
      { name: "Body", min: 31, max: 70 },
      { name: "Right Leg", min: 71, max: 85 },
      { name: "Left Leg", min: 86, max: 100 }
    ];
    return table.find((i) => reversed >= i.min && reversed <= i.max)?.name ?? "Body";
  }
  var ADDITIONAL_HIT_LOCATIONS = {
    "Head": ["Head", "Head", "Right Arm", "Body", "Left Arm", "Body"],
    "Right Arm": ["Right Arm", "Right Arm", "Body", "Head", "Body", "Right Arm"],
    "Left Arm": ["Left Arm", "Left Arm", "Body", "Head", "Body", "Left Arm"],
    "Body": ["Body", "Body", "Left Arm", "Head", "Right Arm", "Body"],
    "Right Leg": ["Right Leg", "Right Leg", "Body", "Right Arm", "Head", "Body"],
    "Left Leg": ["Left Leg", "Left Leg", "Body", "Left Arm", "Head", "Body"]
  };
  var HIT_LOCATIONS = ["Head", "Right Arm", "Left Arm", "Body", "Right Leg", "Left Leg"];

  // api/lib/critical-damage.mjs
  function criticalDamage() {
    return {
      "Energy": {
        "Arm": {
          1: "The attack grazes the target\u2019s arm, causing it to spasm uncontrollably with pain. All tests involving that arm suffer a \u201330 penalty for [[1d5]] rounds",
          2: "The attack smashes into the arm, sending currents of energy crackling down to the fingers and up to the shoulder. The target suffers 1 level of Fatigue, and that arm is Useless for [[1d5]] rounds.",
          3: "The arm suffers superficial burns inflicting no small amount of pain on the target. The target suffers [[1d5]] levels of Fatigue, and can take only a Half Action during his next turn.",
          4: "The shock of the attack causes the character to temporarily lose control of his autonomous functions. He is Stunned for 1 round and is knocked Prone. The arm is Useless for [[1d10]] rounds.",
          5: "The attack causes energy to course through the target\u2019s arm. He is Stunned for 1 round, and the arm is Useless until the target receives medical treatment.",
          6: "The attack wreathes the arm in flame, scorching clothing and armour, and temporarily fusing together the target\u2019s fingers. The target suffers [[1d5]] levels of Fatigue and [[1d5]] Weapon Skill and Ballistic Skill damage, and he must make a Challenging (+0) Toughness test for suffer the Lost Hand condition.",
          7: "With a terrible snapping sound, the heat of the attack boils the marrow in the target\u2019s arm, causing it to crack or even shatter. The target suffers [[1d5]] levels of Fatigue and is Stunned for 1 round. His arm is Useless until it is repaired.",
          8: "Energy ripples across the target\u2019s arm, causing skin and muscle to slough disgustingly from the target\u2019s limb, revealing a sticky red mess of sinew and bone. The target suffers [[1d10]] levels of Fatigue and must make a Challenging (+0) Toughness test or be Stunned for [[1d5]] rounds. He now suffers from the Lost Arm condition.",
          9: "Fire consumes the target\u2019s arm, burning the flesh to a crisp right down to the bone. The target must make an immediate Challenging (+0) Toughness test or die from shock. If he survives, the target suffers [[1d10]] levels of Fatigue and is Stunned for 1 round. The target now suffers from the Lost Arm condition.",
          10: "The attack reduces the arm to a cloud of crimson ash and sends the target crumbling to the ground. He immediately dies from shock, clutching his smoking stump."
        },
        "Body": {
          1: "A blow to the target\u2019s body steals the air from his lungs. The target can take only a Half Action on his next turn.",
          2: "The blast punches the air from the target\u2019s body. He must make a Challenging (+0) Toughness test or be knocked Prone.",
          3: "The attack cooks the flesh on the chest and abdomen. He suffers 2 levels of Fatigue and [[1d5]] Toughness damage.",
          4: "The energy ripples all over the character, scorching his body with horrid third-degree burns. The target suffers [[1d10]] levels of Fatigue, and can only take a Half Action on his next turn.",
          5: "The fury of the attack forces the target to the ground, helplessly covering his face and keening in agony. The target is knocked Prone and must make a Challenging (+0) Agility test or catch fire. The target must also make a Challenging (+0) Toughness test or be Stunned for 1 round.",
          6: "Struck by the full force of the attack, the target is sent reeling to the ground; smoke spiraling out from the wound. The target suffers [[1d5]] levels of Fatigue, is knocked Prone, and is Stunned for [[1d10]] rounds. In addition, he must make a Challenging (+0) Agility test or catch fire.",
          7: "The intense power of the energy attack cooks the target\u2019s organs, burning his lungs and heart with intense heat. The target is Stunned for [[2d10]] rounds, and his Toughness characteristic is permanently reduced by [[1d10]].",
          8: "As the attack washes over the target, his skin turns black and peels off, while melted fat seeps from his clothing and armour. The target is Stunned for [[2d10]] rounds. His Strength, Toughness, and Agility characteristics are reduced by half (rounding up) until he receives medical treatment. Permanently reduce the character\u2019s Fellowship characteristic by [[2d5]].",
          9: "The target is completely encased in fire, melting his skin and bursting his eyes like superheated eggs. He falls to the ground a lifeless corpse, blackened and charred with horrid burns.",
          10: "The target is completely encased in fire, melting his skin and bursting his eyes like superheated eggs. He falls to the ground a lifeless corpse, blackened and charred with horrid burns. If the target is carrying any ammunition, roll [[1d10]]: on a result of 6 or higher, it explodes. Each target within [[1d5]] metres suffers a single hit for [[1d10+5]] Explosive damage to a randomly determined Hit Location. If the target carried any grenades or missiles, these detonate on the character\u2019s corpse with their normal effects one round after his demise."
        },
        "Head": {
          1: "A grazing blow to the head disorientates the target. He suffers a -10 penalty to all tests (except Toughness tests) for 1 round.",
          2: "The blast of energy dazzles the target. He is Blinded for 1 round.",
          3: "The attack cooks off the target's ear, leaving him with a partially burned stump of cartilage. He is Deafened for [[1d5]] hours (or until he receives medical attention).",
          4: "The energy attack burns away all of the hairs on the target's head, as well as leaving him reeling from the injury. The target suffers 2 levels of Fatigue and the target is Blinded for [[1d5]] rounds.",
          5: "A blast of energy envelops the target's head, burning his face and hair, crisping his skin, and causing him to scream like a stuck grox. In addition to losing all hair on his scalp and face, he is Blinded for [[1d10]] rounds and Stunned for 1 round. Permanently reduce the target's Fellowship characteristic by 1.",
          6: "The attack cooks the target's face, melting his features and damaging his eyes. The target suffers [[1d5]] levels of Fatigue and is Blinded for [[1d10]] hours. Permanently reduce his Fellowship and Perception characteristics by [[1d5]].",
          7: "In a gruesome display, the flesh is burned from the target's head, exposing charred bone and muscle underneath. The target suffers [[1d10]] levels of Fatigue. He is Blinded permanently. Roll [[1d10]]; this is the target's new Fellowship characteristic value. If his Fellowship value is already 10 or lower, this can be skipped as no one would notice any difference in his behaviour and demeanour.",
          8: "The target's head is destroyed in a conflagration of fiery death. He does not survive.",
          9: "Superheated by the attack, the target's brain explodes, tearing apart his skull and sending flaming chunks of meat flying at those nearby. The target is very, very dead.",
          10: "Superheated by the attack, the target's brain explodes, tearing apart his skull and sending flaming chunks of meat flying at those nearby. The target is very, very dead. The target's entire body catches fire and runs off headless [[2d10]] metres in a random direction (use the Scatter Diagram on page 230). Anything flammable it passes, including characters, must make a Challenging (+0) Agility test or catch fire (see page 243)."
        },
        "Leg": {
          1: "The blast of energy sears the flesh and bone of the target's leg, leaving a nasty burn scar. The target cannot use the Run or Charge actions for 2 rounds.",
          2: "The attack flash-fries the target's leg, cooking chunks of flesh into char. The target must pass a Challenging (+0) Toughness test or suffer 1 level of Fatigue.",
          3: "A solid blow to the leg sends currents of agony coursing through the target. The target suffers 1 level of Fatigue and is knocked Prone. Reduce his Movement by half (rounding up) for [[1d10]] rounds.",
          4: "The blast causes a nasty compound fracture in the target's leg. Until the target receives medical attention, reduce his Movement by half (rounding up), and he cannot use the Run or Charge actions.",
          5: "The target's leg endures horrific burn damage, fusing clothing and armour with flesh and bone. The target suffers 1 level of Fatigue and is knocked Prone. Reduce his Movement by half (rounding up) for [[2d10]] rounds.",
          6: "The attack burns the target's foot, charring the flesh and emitting a foul aroma. The target suffers 2 levels of Fatigue. He must also make a Challenging (+0) Toughness test. If he succeeds, reduce his Movement by half (rounding up) until he receives medical attention; if he fails, he suffers the Lost Foot condition (see page 243).",
          7: "The energy attack fries the leg, leaving it a mess of blackened flesh. The leg is broken and until repaired, the target counts as having lost the leg. He suffers [[1d5]] levels of Fatigue. He must also make a Challenging (+0) Toughness test or be Stunned for 1 round. He now suffers the Lost Leg condition (see page 243).",
          8: "Energy sears through the bone, causing the leg to be severed. The target suffers [[1d10]] levels of Fatigue and suffers Blood Loss. He must also make a Challenging (+0) Toughness test or be Stunned for 1 round. He now suffers the Lost Leg condition (see page 243).",
          9: "The force of the attack reduces the leg to little more than a chunk of sizzling gristle. The target must make a Challenging (+0) Toughness test or die from shock. He now suffers the Lost Leg condition (see page 243).",
          10: "In a terrifying display of power, the leg immolates and thick fire consumes the target completely. He dies in a matter of agonizing seconds, his scorched corpse surrounded with smoke and flames."
        }
      },
      "Explosive": {
        "Arm": {
          1: "The attack throws the limb backwards, painfully jerking it away from the body. The target suffers 1 level of Fatigue.",
          2: "The force of the blast snaps the bones of the arm in half. The target drops anything held in that hand and must pass a Challenging (+0) Toughness test or be Stunned for 1 round.",
          3: "The explosion removes 1 finger (and the tips from up to [[1d5]] others) from the target's hand. The target suffers [[1d10]] Weapon Skill and [[1d10]] Ballistic Skill damage, and anything he was carrying in that hand is destroyed. If this is an explosive such as a grenade, it detonates; immediately resolve the 9 effect on this table upon the target.",
          4: "The blast rips the sinew of the arm straight from the bone. The target is Stunned for 1 round and must make a Challenging (+0) Toughness test or suffer Blood Loss. The limb is Useless until the target receives medical attention.",
          5: "Fragments from the explosion tear into the target's hand, ripping away flesh and muscle alike. He must immediately make an Ordinary (+10) Toughness test. If he succeeds, permanently reduce his Weapon Skill and Ballistic Skill characteristics by 1; if he fails, he suffers the Lost Hand condition (see page 242).",
          6: "The explosive attack shatters the bone and mangles the flesh, turning the target's arm into a red ruin. The target suffers Blood Loss and [[1d5]] levels of Fatigue. The arm is Useless until he receives medical attention",
          7: "In a violent hail of flesh, the arm is blown apart. The target must immediately make a Challenging (+0) Toughness test or die from shock. If he survives, he suffers [[1d10]] levels of Fatigue, is Stunned for [[1d10]] rounds, and suffers Blood Loss. The target now suffers from the Lost Arm condition (see page 242).",
          8: "The arm disintegrates under the force of the explosion, taking a good portion of the shoulder and chest with it. The target is sent screaming to the ground, where he dies in a pool of his own blood and organs.",
          9: "With a mighty bang the arm is blasted from the target's body, killing the target instantly in a rain of blood droplets. In addition, if the target was carrying a weapon with a power source in his hand (such as a power sword or chainsword), then it violently explodes, inflicting a single hit for [[1d10+5]] Impact damage to a randomly determined Hit Location upon each target to anyone within two metres.",
          10: "With a mighty bang the arm is blasted from the target's body, killing the target instantly in a rain of blood droplets. In addition, if the target was carrying a weapon with a power source in his hand (such as a power sword or chainsword), then it violently explodes, inflicting a single hit for [[1d10+5]] Impact damage to a randomly determined Hit Location upon each target to anyone within two metres. If the target is carrying any ammunition it explodes, inflicting a single hit for [[1d10+5]] Impact damage to a randomly determined Hit Location upon each target within [[1d10]] metres (in addition to the hit noted above). If the target is carrying any grenades or missiles, these also detonate immediately with their normal effects."
        },
        "Body": {
          1: "The explosion flings the target backwards [[1d5]] metres. The target is knocked Prone.",
          2: "The target is blown backwards [[1d5]] metres by a terrific explosion, suffering 1 level of Fatigue per metre travelled. The target is knocked Prone.",
          3: "The force of the blast sends the target sprawling to the ground. The target is knocked backwards [[1d5]] metres, Stunned for 1 round, and is knocked Prone.",
          4: "The power of the explosion rends flesh and bone with horrific results. The target must make a Challenging (+0) Toughness test or suffer from Blood Loss and be Stunned for 1 round.",
          5: "Concussion from the explosion knocks the target to the ground and turns his innards into so much ground meat. The target suffers [[1d5]] levels of Fatigue and is knocked Prone. He must immediately make a Challenging (+0) Toughness test; if he fails, he suffers Blood Loss and his Toughness characteristic is permanently reduced by 1.",
          6: "Chunks of the target's flesh are ripped free by the force of the attack leaving large, weeping wounds. The target is Stunned for 1 round and suffers Blood Loss.",
          7: "The explosive force of the attack ruptures the target's flesh and scrambles his nervous system, knocking him to the ground. The target is Stunned for [[1d10]] rounds and is knocked Prone He also suffers Blood Loss, and must make a Challenging (+0) Toughness test or fall Unconscious.",
          8: "The target's chest explodes outward, disgorging a river of partially cooked organs onto the ground, killing him instantly.",
          9: "Pieces of the target's body fly in all directions as he is torn into bloody gobbets. If the target is carrying any ammunition, it explodes, inflicting a single hit for [[1d10+5]] Impact damage to a randomly determined Hit Location upon each target within [[1d10]] metres. If the target is carrying any grenades or missiles, these detonate immediately.",
          10: "Pieces of the target's body fly in all directions as he is torn into bloody gobbets. If the target is carrying any ammunition, it explodes, inflicting a single hit for [[1d10+5]] Impact damage to a randomly determined Hit Location upon each target within [[1d10]] metres. If the target is carrying any grenades or missiles, these detonate immediately. Anyone within [[1d10]] metres of the target is drenched in gore. Each affected character must make a Challenging (+0) Agility test or suffer a -10 penalty to Weapon Skill and Ballistic Skill tests for 1 round, as blood fouls his sight."
        },
        "Head": {
          1: "The explosion leaves the target confused. He can take only a Half Action on his next turn as he recovers his senses.",
          2: "The flash and noise leaves the target Blinded and Deafened for 1 round.",
          3: "The detonation leaves the target's face a bloody ruin from scores of cuts. Permanent scarring is very likely. The target suffers 2 levels of Fatigue and must make a Challenging (+0) Toughness test or suffer [[1d10]] points of Perception and Fellowship damage.",
          4: "The force of the blast knocks the target to the ground and leaves him senseless. The target suffers [[1d10]] Intelligence damage and is knocked Prone. He must also pass a Challenging (+0) Toughness test; if he fails, he is Stunned for 2 rounds and his Intelligence characteristic is permanently reduced by 1.",
          5: "The explosion flays the flesh from the target's face and bursts his eardrums with its force. The target is Stunned for [[1d10]] rounds and is permanently Deafened. Permanently reduce his Fellowship characteristic by 1d5.",
          6: "The target's head explodes under the force of the attack, leaving his headless corpse to spurt blood from the neck for the next few minutes. Needless to say, this is instantly and messily fatal.",
          7: "Both head and body are blown into a mangled mess, instantly killing the target. If he is carrying any ammunition, it explodes, inflicting a single hit for [[1d10+5]] Impact damage to a randomly determined Hit Location on each target within [[1d5]] metres. If the target was carrying any grenades or missiles, these also detonate immediately with their normal effects.",
          8: "In a series of unpleasant explosions the target's head and torso peel apart, leaving a gory mess on the ground. For the rest of the fight, anyone moving over this spot must make a Challenging (+0) Agility test or fall Prone.",
          9: "The target ceases to exist in any tangible way, entirely turning into a kind of bright red mist that spreads through the surrounding area. He cannot get much deader than this, except...",
          10: "The target ceases to exist in any tangible way, entirely turning into a kind of bright red mist that spreads through the surrounding area. Such is the unspeakably appalling manner in which the target was killed that each of the target's allies within two metres of where the target stood must make an immediate Challenging (+0) Willpower test. If an ally fails the test, he must spend his next turn fleeing from the attacker."
        },
        "Leg": {
          1: "A glancing blast sends the character backwards one metre. The target must make a Challenging (+0) Toughness test or be knocked Prone.",
          2: "The force of the explosion takes the target's feet out from under him. He is knocked Prone and cannot use any Movement action except for the Half Move action for [[1d5]] rounds.",
          3: "The concussion causes the target's leg to fracture. The target suffers [[2d10]] Agility damage.",
          4: "The explosion sends the target spinning through the air. He is flung [[1d5]] metres away in a random direction using the Scatter Diagram. It takes the target a Full Action to regain his feet, and his Movement is reduced by half (rounding up) for [[1d10]] rounds.",
          5: "Explosive force removes part of the target's foot and scatters the ragged remnants over a wide area. The target must make a Difficult (-10) Toughness test or suffer [[1d5]] levels of Fatigue. Permanently reduce his Agility characteristic by 1d5.",
          6: "The concussive force of the blast shatters the target's leg bones and splits apart flesh. The target suffers [[1d10]] levels of Fatigue. The leg is Useless until he receives medical attention. The target must make a Challenging (+0) Toughness test; if he fails, he suffers the Lost Foot condition (see page 198).",
          7: "The explosion reduces the target's leg into a hunk of smoking meat. The target must immediately make a Challenging (+0) Toughness test or die from shock. If he survives, he suffers [[1d10]] levels of Fatigue, is Stunned for [[1d10]] rounds, and suffers Blood Loss. He now suffers the Lost Leg condition (see page 198).",
          8: "The blast tears the leg from the body in a geyser of gore, sending him crashing to the ground, blood pumping from the ragged stump. This grievous wound is instantly fatal.",
          9: "The leg explodes in an eruption of blood, killing the target immediately and sending tiny fragments of bone, clothing, and armour hurtling off in all directions. Each target within 2 metres suffers a single hit for 1d10+2 Impact damage to a randomly determined Hit Location.",
          10: "The leg explodes in an eruption of blood, killing the target immediately and sending tiny fragments of bone, clothing, and armour hurtling off in all directions. Each target within 2 metres suffers a single hit for 1d10+2 Impact damage to a randomly determined Hit Location. If the target is carrying any ammunition it detonates, inflicting a single hit for [[1d10+5]] Impact damage to a randomly determined Hit Location upon each target within [[1d10]] metres (in addition to the hit noted above). If the target is carrying any grenades or missiles, these detonate immediately with their normal effects."
        }
      },
      "Impact": {
        "Arm": {
          1: "The attack strikes the target's limb with a powerful blow. He drops anything he was holding in that hand.",
          2: "The strike leaves a deep bruise, possibly causing minor fractures in the arm. The target suffers 1 level of Fatigue.",
          3: "The impact smashes into the arm or whatever the target is holding, ripping it away and leaving the target reeling from the pain. He is Stunned for 1 round and drops anything he was holding in that hand. Roll 1d10; on a result of 1, anything the target was holding in that hand is badly damaged and unusable until repaired.",
          4: "The impact crushes flesh and bone. The target drops anything he was holding in that hand, and must make a Challenging (+0) Toughness test or suffer [[1d10]] Weapon Skill and [[1d10]] Ballistic Skill damage.",
          5: "Muscle and bone take a pounding as the attack rips into the arm. The limb is Useless until the target receives medical attention.",
          6: "The attack pulverises the target's hand, crushing and breaking [[1d5]] fingers. The target suffers 1 level of Fatigue. He must make a Challenging (+0) Toughness test; if he fails, permanently reduce his Weapon Skill and Ballistic Skill characteristics by 2.",
          7: "With a loud snap, the arm bone is shattered and left hanging limply at the target's side, dribbling blood onto the ground. The target suffers Blood Loss. The arm is Useless until the target receives medical attention.",
          8: "The force of the attack takes the arm off just below the shoulder, showering blood and gore across the ground. The target must immediately make a Challenging (+0) Toughness test or die from shock. If he survives, he suffers [[1d5]] levels of Fatigue, is Stunned for [[1d10]] rounds, and suffers Blood Loss. He also now suffers from the Lost Arm condition (see page 242).",
          9: "In a rain of blood, gore, and meat, the target's arm is removed from his body. Screaming incoherently, he twists about in agony for a few seconds before collapsing to the ground and dying.",
          10: "In a rain of blood, gore, and meat, the target's arm is removed from his body. Screaming incoherently, he twists about in agony for a few seconds before collapsing to the ground and dying. As the arm is removed by the force of the attack, bone, chunks of flesh, clothing, and armour fragments fly about like blood-soaked shrapnel. Each target within 2 metres suffers a single hit for 1d5-3 Impact damage to a randomly determined Hit Location."
        },
        "Body": {
          1: "A blow to the target's body steals the breath from his lungs. The target can take only a Half Action on his next turn.",
          2: "The impact punches the air from the target's body. He suffers 1 level of Fatigue and is knocked Prone.",
          3: "The attack breaks a rib with a resounding crunch. The target is Stunned for 1 round and knocked Prone.",
          4: "The blow batters the target, shattering a rib. The target suffers [[1d10]] Toughness damage and must make a Challenging (+0) Agility test or be knocked Prone.",
          5: "A solid blow to the chest pulverises the target's innards, and he momentarily doubles over in pain, clutching himself and crying in agony. The target is Stunned for 2 rounds and must make a Challenging (+0) Toughness test or suffer [[1d5]] levels of Fatigue.",
          6: "The attack knocks the target sprawling on the ground. The target suffers [[1d5]] levels of Fatigue, is flung [[1d5]] metres away from the attacker (stopping if he hits a solid object), and falls Prone. He is Stunned for 2 rounds.",
          7: "With an audible crack, [[1d5]] of the target's ribs break. Permanently reduce the target's Toughness characteristic by 1d5. Until he receives medical attention, at the end of each round in which this character took an action, roll 1d10. On a result of 1 or 2, the character dies instantly as a shattered rib pierces a vital organ.",
          8: "The force of the attack ruptures several of the target's organs and knocks him down, gasping in wretched pain. The target suffers Blood Loss. Permanently reduce his Toughness characteristic by 1d10.",
          9: "The target jerks back from the force of the attack, throwing back his head and spewing out a jet of blood before crumpling to the ground dead.",
          10: "The target jerks back from the force of the attack, throwing back his head and spewing out a jet of blood before crumpling to the ground dead. The target's lifeless form is thrown [[1d10]] metres directly away from the attack. Any target in the corpse's path must make a Challenging (+0) Agility test or be knocked Prone."
        },
        "Head": {
          1: "The impact fills the target's head with a terrible ringing noise. The target must make a Challenging (+0) Toughness test or suffer 1 level of Fatigue.",
          2: "The hit causes the target's sight to blur and his head to spin. The target suffers a -10 penalty to Perception and Intelligence tests for [[1d5]] rounds.",
          3: "The target's nose breaks in a torrent of blood, blinding him for 1 round. The target must make a Challenging (+0) Toughness test or be Stunned for 1 round.",
          4: "The concussive strike staggers the target. The target must make a Challenging (+0) Toughness test or be Stunned for 1 round and knocked Prone.",
          5: "The force of the blow sends the target reeling in pain. The target suffers 1 level of Fatigue, is Stunned for 1 round, and staggers backwards [[1d5]] metres. Permanently reduce his Intelligence characteristic by 1.",
          6: "The target's head is snapped back by the attack, leaving him staggering around trying to control mind-numbing pain. The target is Stunned for [[1d5]] rounds, is knocked backwards [[1d5]] metres, and must make a Challenging (+0) Agility test or be knocked Prone.",
          7: "The attack slams into the target's head, fracturing his skull and opening a long tear in his scalp. The target is Stunned for [[1d10]] rounds. His Movement is halved (rounding up) for [[1d10]] hours.",
          8: "With a sickening crunch, the target's head snaps around to face the opposite direction. The twisted vertebrae immediately sever every connection within the target's neck, and his death is instantaneous.",
          9: "The target's head bursts like an overripe fruit and sprays blood, bone, and brains in all directions. Each target within 4 metres of the deceased must make a Challenging (+0) Agility test or suffer a -10 penalty to his Weapon Skill and Ballistic Skill tests on his next turn, as gore gets in his eyes or obscures his visor.",
          10: "The target's head bursts like an overripe fruit and sprays blood, bone, and brains in all directions. Each target within 4 metres of the deceased must make a Challenging (+0) Agility test or suffer a -10 penalty to his Weapon Skill and Ballistic Skill tests on his next turn, as gore gets in his eyes or obscures his visor. The attack was so powerful that it passes through the target and strikes another target nearby. If the hit was from a melee weapon, the attacker may immediately make another attack (with the same weapon) against any other target he can reach without moving. If the hit was from a ranged weapon, he may immediately make another attack (with the same weapon) against any target standing directly behind the original target and within range of his weapon."
        },
        "Leg": {
          1: "A blow to the leg results in deep bruises and teeth-clenching pain. The target suffers 1 level of Fatigue.",
          2: "A grazing strike against the leg slows the target. The target's Movement is reduced by half (rounding up) for 1 round. He must make a Challenging (+0) Toughness test or be Stunned for 1 round and fall Prone.",
          3: "A solid blow to the leg sends lightning agony coursing through the target. He is knocked Prone and suffers [[1d10]] Agility damage.",
          4: "A powerful impact causes micro-fractures in the target's bones, inflicting considerable agony. The target is knocked Prone and suffers [[2d10]] Agility damage.",
          5: "The blow breaks the target's leg with an agonising snap. He is Stunned for 1 round and knocked Prone. Reduce his Movement to 1 metre until he receives medical attention.",
          6: "With a sharp cracking noise, several of the tiny bones in the target's foot snap like twigs. The target suffers 2 levels of Fatigue, and his Movement is halved (rounded up) until he receives medical attention. He must make a Challenging (+0) Toughness test or suffer the Lost Foot condition (see page 243).",
          7: "With a nasty crunch, the leg is broken and the target is left mewling in pain. He is Stunned for 2 round and falls Prone. The leg is Useless until the target receives medical attention.",
          8: "The force of the attack rips the lower half of the leg away in a stream of blood. The target must immediately make a Challenging (+0) Toughness test or die from shock. If he survives, he suffers Blood Loss and suffers the Lost Leg condition (see page 243). Permanently reduce his Agility Characteristic by 1d5.",
          9: "The hit rips apart the flesh of the leg, causing blood to spray out in all directions. Even as the target tries futilely to stop the sudden flood of vital fluid, he falls to the ground and dies in a spreading pool of gore.",
          10: "The hit rips apart the flesh of the leg, causing blood to spray out in all directions. Even as the target tries futilely to stop the sudden flood of vital fluid, he falls to the ground and dies in a spreading pool of gore. Such is the agony of the target's death that his terrible screams drown out all conversation within [[2d10]] metres for the rest of the round."
        }
      },
      "Rending": {
        "Arm": {
          1: "The slashing attack tears free whatever the target was carrying. He drops anything he was holding in that hand.",
          2: "Deep cuts cause the target to drop his arm. He suffers 1 level of Fatigue and releases anything he was holding in that hand.",
          3: "The attack shreds the target's arm into ribbons, causing the target to scream in pain. He drops anything he was holding in that hand, and must make a successful Challenging (+0) Toughness test or suffer Blood Loss.",
          4: "The attack flays the skin from the limb, filling the air with blood and the sounds of his screaming. The target suffers 2 levels of Fatigue and falls Prone. The arm is Useless for [[1d10]] rounds.",
          5: "A bloody and very painful-looking furrow is opened up in the target's arm. He suffers Blood Loss and drops anything he was holding in that hand. The arm is Useless until the target receives medical attention.",
          6: "The blow mangles flesh and muscle as it hacks into the target's hand, liberating [[1d5]] fingers in the process (a roll of a 5 means that the thumb has been sheared off as well). The target is Stunned for 1 round and must immediately make a Challenging (+0) Toughness test or suffers the Lost Hand condition (see page 242).",
          7: "The attack rips apart skin, muscle, bone, and sinew with ease, turning the target's arm into a dangling ruin of severed veins and spurting blood. He suffers Blood Loss and [[1d10]] Strength damage. The arm is Useless until the target receives medical attention.",
          8: "With an assortment of unnatural, wet, ripping sounds, the arm flies free of the body trailing blood behind it in a crimson arc. The target must immediately make a Challenging (+0) Toughness test or die from shock. If he survives, he is Stunned for [[1d10]] rounds and suffers Blood Loss. He suffers from the Lost Arm condition (see page 242).",
          9: "The attack slices clean through the arm and into the torso, drenching the ground in blood and gore. The target is killed instantly, leaving a ruined corpse on the ground.",
          10: "The attack slices clean through the arm and into the torso, drenching the ground in blood and gore. The target is killed instantly, leaving a ruined corpse on the ground. As the arm falls to the ground its fingers spasm uncontrollably, pulling the trigger of any held weapon. If the target was carrying a ranged weapon, roll 1d100. On a result of 96 or higher, a single randomly determined target within [[2d10]] metres is hit struck by a single hit from that weapon on a randomly determined Hit Location."
        },
        "Body": {
          1: "If the target is not wearing armour on this location, he suffers 1 level of Fatigue from a painful laceration. If he is wearing armour, there is no effect, and he thanks the Emperor for his foresight.",
          2: "A powerful slash opens a painful rent in the target's body. He suffers 1 level of Fatigue and must make a Challenging (+0) Toughness test or be Stunned for 1 round.",
          3: "The attack rips a large patch of skin from the target's torso, leaving him gasping in pain. The target is Stunned for 1 round and must make a Challenging (+0) Toughness test or suffer Blood Loss.",
          4: "The blow opens up a long wound in the target's torso, causing him to double over in terrible pain. The target is Stunned for 1 round and suffers Blood Loss.",
          5: "A torrent of blood spills from the deep cuts, making the ground slick with gore. The target suffers Blood Loss and suffers [[1d10]] Toughness damage. Any character attempting to move through this pool of blood must make a Challenging (+0) Agility test or fall Prone.",
          6: "The mighty attack takes a sizeable chunk out of the target and knocks him to the ground as he clutches the oozing wound, shrieking in pain. The target is knocked Prone, suffers Blood Loss, and suffers [[1d10]] Toughness damage.",
          7: "The attack cuts open the target's abdomen, threatening to expose his entrails. The target suffers Blood Loss. Permanently reduce his Toughness characteristic by 1d5. Until he receives medical attention, at the end of each round, if he took any actions (besides holding his guts in and waiting for a medic), roll 1d10. On a result of 1 or 2, he suffers an additional [[2d10]] Rending damage.",
          8: "With a vile tearing noise, the skin on the target's chest comes away revealing a red ruin of muscle. He must succeed on a Challenging (+0) Toughness test or perish. If he survives, he is Stunned for 1 round and suffers Blood Loss. Permanently reduce his Toughness characteristic by 1d10.",
          9: "The powerful blow cleaves the target from gullet to groin, revealing his internal organs and spilling them on to the ground before him. The target is now quite dead.",
          10: "The powerful blow cleaves the target from gullet to groin, revealing his internal organs and spilling them on to the ground before him. The target is now quite dead. The area and the target are awash with slippery gore. For the rest of the fight, any character who moves within four metres of the target's corpse must make a Challenging (+0) Agility test or fall Prone."
        },
        "Head": {
          1: "The attack tears a painful rent in the target's face. If he is wearing a helmet, he suffers no ill effects; otherwise, he suffers 1 level of Fatigue.",
          2: "The attack slices open the target's scalp, which immediately begins to bleed profusely, spilling into his eyes. The target suffers a -10 penalty to Weapon Skill and Ballistic Skill tests for the next [[1d10]] rounds. He must pass a Challenging (+0) Toughness test or suffer Blood Loss.",
          3: "The attack rips open the target's face with a vicious shredding sound. He is Stunned for 1 round and suffers Blood Loss. If he is wearing a helmet, it is torn off.",
          4: "The attack slices across one of the target's eye sockets, possibly scooping out the eye. The target suffers [[1d10]] Perception damage. He must make a Routine (+20) Toughness; test if he fails, he suffers the Lost Eye condition (see page 242).",
          5: "The attack tears the target's helmet from his head. If he is not wearing a helmet, the target instead loses an ear and is Deafened until he receives medical attention. If he loses an ear, he must also must pass a Challenging (+0) Toughness test or have his Fellowship characteristic permanently reduced by 1. The target is Stunned for [[1d5]] rounds.",
          6: "The blow rips violently across the target's face, taking with it an important feature. He suffers [[1d5]] levels of Fatigue and suffers Blood Loss. Roll [[1d10]] to see what the target has lost.\n1-3: Eye (see the Lost Eye condition on page 242),\n4-7: Nose (permanently reduce his Fellowship characteristic by [[1d10]]),\n8-10: Ear (the target is Deafened until he receives medical attention).",
          7: "In a splatter of skin and teeth, the attack removes most of the target's face. The strike might not have slain him, but the target's words are forever slurred as a result of this vicious injury. The target is Stunned for 1 round and suffers Blood Loss. He is permanently Blinded. Permanently reduce his Fellowship characteristic by 1d10.",
          8: "The blow slices into the side of the target's head causing his eyes to pop out and his brain to ooze down his cheek like spilled jelly. He is dead before he hits the ground.",
          9: "With a sound not unlike a wet sponge being torn in half, the target's head flies free of its body and sails through the air, landing harmlessly [[2d10]] metres away with a soggy thud. The target is instantly slain.",
          10: "With a sound not unlike a wet sponge being torn in half, the target's head flies free of its body and sails through the air, landing harmlessly [[2d10]] metres away with a soggy thud. The target is instantly slain. The target's neck spews blood in a torrent, drenching all those within [[1d5]] metres and forcing each effected target to make a Challenging (+0) Agility test. Each character who fails the Test suffers a -10 penalty to Weapon Skill and Ballistic Skill tests for 1 round, as gore fills his eyes or fouls his visor."
        },
        "Leg": {
          1: "The attack knocks the limb backwards, painfully twisting it awkwardly. The target suffers 1 level of Fatigue.",
          2: "The target's kneecap splits open. He must make a Challenging (+0) Agility test or fall Prone and suffer Blood Loss as the injured extremity hits the ground.",
          3: "The attack rips a length of flesh from the leg. The target suffers Blood Loss and suffers [[1d5]] Agility damage.",
          4: "The attack rips the kneecap free from the target's leg, and he collapses to the ground. The target is knocked Prone and suffers [[1d10]] Agility Damage. His Movement values are halved (rounding up) until he receives medical attention.",
          5: "In a spray of blood, the target's leg is deeply slashed, exposing bone, sinew, and muscle. The target suffers Blood Loss. He must make a Challenging (+0) Toughness test; if he fails, permanently reduce his Agility characteristic by 1.",
          6: "The blow slices a couple of centimetres off the end of the target's foot. The target suffers Blood Loss. He must make a Challenging (+0) Toughness test. If he succeeds, his Movement is halved (rounding up) until he receives medical attention. If he fails, he suffers the Lost Foot condition (see page 243).",
          7: "The force of the blow cuts deep into the leg, grinding against bone and tearing ligaments apart. The target is Stunned for 1 round, is knocked Prone, and suffers Blood Loss. The leg is Useless until the target receives medical attention.",
          8: "In a single bloody hack the target's leg is lopped off, spurting its vital fluids across the ground. The target must immediately make a Challenging (+0) Toughness test or die from shock. If he survives, he is Stunned for [[1d10]] rounds and suffers Blood Loss. He suffers the Lost Leg condition (see page 243).",
          9: "With a meaty chop, the leg comes away at the hip. The target pitches to the ground howling in agony before dying.",
          10: "With a meaty chop, the leg comes away at the hip. The target pitches to the ground howling in agony before dying. The tide of blood is so intense that, for the remainder of the encounter, any character who makes a Run or Charge action within 6 metres of the corpse must make a Challenging (+0) Agility test or be knocked Prone."
        }
      }
    };
  }
  function getFuzzy(obj, term) {
    if (term.toUpperCase() === "LEFT LEG" || term.toUpperCase() === "RIGHT LEG") {
      term = "Leg";
    }
    if (term.toUpperCase() === "LEFT ARM" || term.toUpperCase() === "RIGHT ARM") {
      term = "Arm";
    }
    if (obj[term]) return obj[term];
    for (const [name, entry] of Object.entries(obj)) {
      if (term.toUpperCase() === name.toUpperCase()) {
        return entry;
      }
    }
  }
  function getCriticalDamage(type, location, amount) {
    const criticalDamageMap = criticalDamage();
    const damageMap = getFuzzy(criticalDamageMap, type);
    if (!damageMap) return null;
    const locationMap = getFuzzy(damageMap, location);
    if (!locationMap) return null;
    return locationMap[amount > 10 ? 10 : amount];
  }

  // api/lib/pipeline.mjs
  var CHECKPOINTS = Object.freeze({
    // --- attack pipeline (default namespace) — to-hit test ---
    MODIFIERS: "MODIFIERS",
    // accumulate to-hit modifiers before the d100
    POST_ROLL: "POST_ROLL",
    // after the d100: jam / overheat / all-out, may cancel success
    ON_MISS: "ON_MISS",
    // after a missed attack (e.g. Blast scatter)
    // --- hit count ---
    HIT_COUNT_MULT: "HIT_COUNT_MULT",
    // multiply extra hits (runs before the RoF cap)
    HIT_COUNT_BONUS: "HIT_COUNT_BONUS",
    // add flat extra hits (runs after the RoF cap)
    // --- per hit ---
    PENETRATION: "PENETRATION",
    // adjust penetration
    // --- per-hit damage roll ---
    DAMAGE_POOL: "DAMAGE_POOL",
    // shape the dice pool (extra dice, keep-highest)
    DIE_ADJUST: "DIE_ADJUST",
    // per-die transforms + Righteous Fury threshold
    DAMAGE_MODS: "DAMAGE_MODS",
    // add flat / bonus-dice damage modifiers
    ON_HIT: "ON_HIT",
    // per hit, after soak: on-hit target effects (Concussive, Crippling)
    // --- defensive reaction ---
    PARRY: "PARRY",
    // modifiers for a Parry (WS) test
    POST_PARRY: "POST_PARRY",
    // after the Parry test, once success is known (Power Field weapon destruction)
    EVASION: "EVASION",
    // modifiers for a Dodge (Ag) evasion test
    // --- test pipeline: generic characteristic / skill tests (d100 box, Fear,
    //     acquisition, …). Rules gate on test_name / has_talent / conditions. ---
    TEST_MODIFIERS: "test.MODIFIERS",
    // accumulate modifiers before a generic test
    TEST_POST_ROLL: "test.POST_ROLL",
    // after a generic test resolves (narrative effects, may cancel)
    // --- upkeep pipeline (Phase 4): per-actor ticks against the EncounterState.
    //     Rules read the actor's active conditions and declare damage / tests;
    //     the engine owns duration decrement, severity decay, and cooldowns. ---
    UPKEEP_ROUND_START: "upkeep.ROUND_START",
    // start of the round (ship encounters; tickEncounter has no such phase)
    UPKEEP_TURN_START: "upkeep.TURN_START",
    // start of the actor's turn (On Fire burns, …)
    UPKEEP_TURN_END: "upkeep.TURN_END",
    // end of the actor's turn (Toxified test, cooldowns clear)
    UPKEEP_ROUND_END: "upkeep.ROUND_END",
    // end of the round (Haywire decay, durations tick)
    // --- power pipeline (Phase 6): the Focus Power flow (DH2 p.194–198). Rules
    //     read the psyker facts (psy rating, push, class, doubles) and steer the
    //     Phenomena/Perils chain; the engine owns the psy-strength maths, the
    //     d100, the doubles test, and the table rolls. ---
    POWER_MODIFIERS: "power.MODIFIERS",
    // before the Focus Power d100 (talents, push bonuses)
    POWER_POST_ROLL: "power.POST_ROLL",
    // roll known; Phenomena decided (flag phenomena / no_phenomena)
    POWER_PHENOMENA: "power.PHENOMENA",
    // after the Phenomena roll (reroll_phenomena, riders)
    POWER_PERILS: "power.PERILS",
    // after a Perils of the Warp roll
    POWER_EFFECT: "power.EFFECT",
    // the power resolves (rider damage, narrative effects)
    // --- ship_build pipeline (RT voidships): the first pipeline that rolls no
    //     dice. lib/ship-build.mjs owns the fold (base → set → += per stat);
    //     rules contribute stat effects per part and adjust the folded line. ---
    SHIP_HULL: "ship_build.HULL",
    // first: declarations (built-ins, class grants, component modifiers, actions) -> ship facts
    SHIP_BASE: "ship_build.BASE",
    // once per ship, before the parts (base values every vessel has)
    SHIP_COMPONENTS: "ship_build.COMPONENTS",
    // once per part (hull, component, upgrade/history), component scope bound
    SHIP_DERIVED: "ship_build.DERIVED",
    // once per stat line, after the fold (house rules: `set armour = …`)
    SHIP_MODIFIERS: "ship_build.MODIFIERS",
    // once per modifier source (a rules text on the ship): `declare modifier …`
    SHIP_VALIDATE: "ship_build.VALIDATE",
    // checks: once per part (bound rules) and once for the ship: `declare finding …`
    // --- ship_change pipeline: one change to a ship in play (a pool lost or restored, a component's state, a
    //     status). BEFORE rules may reduce, set, cancel or replace it; AFTER rules raise further effects. ---
    SHIP_CHANGE_BEFORE: "ship_change.BEFORE",
    // the change is known, nothing applied yet
    SHIP_CHANGE_AFTER: "ship_change.AFTER"
    // the change is applied (change before / after known)
  });
  var PIPELINES = Object.freeze({
    attack: Object.values(CHECKPOINTS).filter((c) => !c.includes(".")),
    test: Object.values(CHECKPOINTS).filter((c) => c.startsWith("test.")),
    upkeep: Object.values(CHECKPOINTS).filter((c) => c.startsWith("upkeep.")),
    power: Object.values(CHECKPOINTS).filter((c) => c.startsWith("power.")),
    ship_build: Object.values(CHECKPOINTS).filter((c) => c.startsWith("ship_build.")),
    ship_change: Object.values(CHECKPOINTS).filter((c) => c.startsWith("ship_change."))
  });
  var CHECKPOINT_SET = new Set(Object.values(CHECKPOINTS));
  var Registry = class {
    constructor() {
      this._buckets = /* @__PURE__ */ new Map();
      this._seq = 0;
      this._tables = /* @__PURE__ */ new Map();
    }
    /** Register a compiled roll_table (keyed case-insensitively by name). */
    addTable(table) {
      if (table && table.name) this._tables.set(String(table.name).toLowerCase(), table);
      return this;
    }
    addTables(tables = []) {
      for (const t of tables) this.addTable(t);
      return this;
    }
    /** Look up a roll_table by name (case-insensitive), or undefined. */
    table(name) {
      return this._tables.get(String(name ?? "").toLowerCase());
    }
    tables() {
      return [...this._tables.values()];
    }
    add(effect) {
      if (!effect || typeof effect.apply !== "function" || !CHECKPOINT_SET.has(effect.checkpoint)) {
        throw new Error(`Invalid effect: needs a known checkpoint and an apply() (got ${effect?.id ?? effect})`);
      }
      const e = { priority: 0, ...effect, _seq: this._seq++ };
      if (!this._buckets.has(e.checkpoint)) this._buckets.set(e.checkpoint, []);
      this._buckets.get(e.checkpoint).push(e);
      return this;
    }
    addAll(effects = []) {
      for (const e of effects) this.add(e);
      return this;
    }
    /** Effects bound to a checkpoint, ordered by (priority, insertion). */
    at(checkpoint) {
      const list = this._buckets.get(checkpoint) ?? [];
      return [...list].sort((a, b) => a.priority - b.priority || a._seq - b._seq);
    }
    all() {
      return [...this._buckets.values()].flat();
    }
  };
  function runCheckpoint(registry, checkpoint, ctx) {
    for (const eff of registry.at(checkpoint)) {
      if (ctx?.suppressed?.has(eff.name)) continue;
      if (eff.when && !eff.when(ctx)) continue;
      eff.apply(ctx);
      if (ctx && Array.isArray(ctx.log)) {
        ctx.log.push({ checkpoint, effect: eff.id ?? "(anonymous)", source: eff.source });
      }
    }
  }

  // api/lib/context.mjs
  var RollContext = class {
    constructor(init = {}) {
      this.log = [];
      Object.assign(this, init);
    }
  };

  // api/lib/policies.mjs
  var PERSONAL_ACTIONS = Object.freeze(["Half", "Full", "Reaction", "Free"]);
  var SHIP_ACTIONS = Object.freeze([...PERSONAL_ACTIONS, "Manoeuvre", "Shooting", "Extended"]);
  var LINES = {
    dh2: Object.freeze({
      system: "dh2",
      /** DH2 p.24: DoS = 1 + tens difference. */
      degrees: (target, roll, success) => success ? 1 + getDegree(target, roll) : 1 + getDegree(roll, target),
      modifierCap: 60,
      /** DH2 p.139: a successful test on an Unnatural characteristic gains half its value (round up) in DoS. */
      unnaturalDos: true,
      ship: null,
      actionTypes: PERSONAL_ACTIONS
    }),
    rt1: Object.freeze({
      system: "rt1",
      /** RT core: one degree for every full 10 points the roll beats (or misses) the target. */
      /*  (RT Core "The Core Mechanic": "For each full 10 points by which the Characteristic was exceeded"). The margin,
       *  not the tens digits: 39 vs 45 is 0 degrees, where a tens-digit count would give 1. */
      degrees: (target, roll, success) => Math.max(0, Math.floor((success ? target - roll : roll - target) / 10)),
      modifierCap: 60,
      /** RT: an Unnatural characteristic multiplies its bonus; it grants no extra degrees. */
      unnaturalDos: false,
      ship: Object.freeze({
        /** A modifier source counts toward the stat tally unless its stat line already includes it: a book ship's
         *  printed stats already contain its components' effects. */
        countsInTally: (ship, source) => !(ship.source === "book" && source.fromComponent),
        /** Power the ship gains or loses from its rules ("the ship suffers −2 Power"): not from components, card
         *  abilities or the printed modifier line. */
        adjustsPower: (source, item) => item.target === "Power" && !["component", "card", "printed"].includes(source.kind),
        /** Ship actions (R5, 2026-12-22): RT procedures, resolved with the ship's `declare action_modifier` facts
         *  (mods: [{ field, value, source, text }]). The rules' bonuses come from the DSL; the procedure is RT's. */
        actions: Object.freeze({
          /** RT Core p.228 Extended Repairs: a Tech-Use Test per week, degrees of success and failure tallied.
           *  Success (DoS > DoF): 1d5 Hull Integrity back (never above the maximum) and every damaged,
           *  depressurised and unpowered Component restored; destroyed ones must be replaced. Bonuses:
           *  action_modifier "Extended Repairs" hull_integrity n (Easy to Repair: +2), test n (to each Tech-Use Test). */
          "Extended Repairs": (inp = {}, mods = [], rng = Math.random) => {
            const weeks = Array.isArray(inp.weeks) ? inp.weeks : [];
            const dos = weeks.length ? weeks.reduce((a, w) => a + (Number(w.dos) || 0), 0) : Number(inp.dos) || 0;
            const dof = weeks.length ? weeks.reduce((a, w) => a + (Number(w.dof) || 0), 0) : Number(inp.dof) || 0;
            const sum = (f) => mods.filter((m) => m.field === f).reduce((a, m) => a + (Number(m.value) || 0), 0);
            const success = dos > dof;
            const roll = inp.roll != null ? Math.max(1, Math.min(5, Number(inp.roll) || 1)) : 1 + Math.floor(rng() * 5);
            const bonus = sum("hull_integrity");
            let restored = success ? roll + bonus : 0;
            const cur = inp.integrity != null ? Number(inp.integrity) : null;
            const max = inp.maxIntegrity != null ? Number(inp.maxIntegrity) : null;
            let capped = false;
            if (success && cur != null && max != null && cur + restored > max) {
              restored = Math.max(0, max - cur);
              capped = true;
            }
            return {
              action: "Extended Repairs",
              success,
              dos,
              dof,
              roll: success ? roll : null,
              bonus,
              restored,
              capped,
              integrity: cur != null ? cur + restored : null,
              testModifier: sum("test"),
              restoresComponents: success,
              modifiers: mods,
              text: success ? `Repairs succeed (${dos} DoS vs ${dof} DoF): +${restored} Hull Integrity (1d5 = ${roll}${bonus ? ` ${bonus > 0 ? "+" : "\u2212"} ${Math.abs(bonus)} from the ship's rules` : ""}${capped ? ", capped at the maximum" : ""}); damaged, depressurised and unpowered Components are restored.` : `Repairs fail (${dos} DoS vs ${dof} DoF): nothing is repaired.`
            };
          }
        })
      }),
      actionTypes: SHIP_ACTIONS
    })
  };
  var POLICIES = Object.freeze({
    ...LINES,
    rt2: Object.freeze({
      system: "rt2",
      degrees: LINES.dh2.degrees,
      modifierCap: 60,
      unnaturalDos: false,
      ship: LINES.rt1.ship,
      actionTypes: SHIP_ACTIONS
    })
  });
  var policyFor = (system) => Object.hasOwn(POLICIES, system) ? POLICIES[system] : POLICIES.dh2;

  // api/lib/tables.mjs
  function resolveTable(table, rng, modifier = 0, { row = null } = {}) {
    if (row != null) {
      const wanted = String(row).toLowerCase();
      const named = table.rows.find((r) => r.text.toLowerCase() === wanted);
      if (!named) throw new Error(`roll_table "${table.name}" has no row "${row}"`);
      return { table: table.name, roll: null, modifier, text: named.text, statuses: named.statuses, actions: named.actions, fixed: true };
    }
    let natural = 0;
    for (let k = 0; k < table.die.count; k++) natural += d(table.die.sides, rng, table.name);
    const roll = natural + modifier;
    const max = table.die.count * table.die.sides;
    const lookup = Math.min(max, Math.max(table.die.count, roll));
    const hit = table.rows.find((r) => lookup >= r.lo && lookup <= r.hi);
    return { table: table.name, roll, modifier, text: hit?.text ?? "(no matching row)", statuses: hit?.statuses ?? [], actions: hit?.actions ?? [], fixed: false };
  }

  // api/lib/rules/_util.mjs
  var entryName = (x) => x && typeof x === "object" ? String(x.name ?? "") : String(x ?? "");
  var canonEntry = (x) => {
    if (x && typeof x === "object") {
      return { name: String(x.name ?? ""), level: x.level ?? null };
    }
    const s = String(x ?? "").trim();
    const m = /\((\d+)\)\s*$/.exec(s) ?? /\s(\d+)$/.exec(s);
    return m ? { name: s.slice(0, m.index).trim(), level: parseInt(m[1]) } : { name: s, level: null };
  };
  var canonList = (list) => (list ?? []).map(canonEntry);
  var entryLevel = (x) => {
    if (x && typeof x === "object") return x.level ?? null;
    const m = /\((\d+)\)/.exec(String(x ?? "")) ?? /\s(\d+)$/.exec(String(x ?? ""));
    return m ? parseInt(m[1]) : null;
  };
  var normName = (s) => String(s ?? "").toLowerCase().replace(/[\s_-]+/g, "");
  var hasQuality = (qualities, name) => (qualities ?? []).some((q) => normName(entryName(q)).startsWith(normName(name)));
  var qualityLevel = (qualities, name, fallback) => {
    const q = (qualities ?? []).find((x) => normName(entryName(x)).startsWith(normName(name)));
    if (q === void 0) return fallback;
    return entryLevel(q) ?? fallback;
  };

  // api/lib/dsl/tokenizer.mjs
  var DslError = class extends Error {
    constructor(message, line, col) {
      super(`${message} (line ${line}, col ${col})`);
      this.name = "DslError";
      this.rawMessage = message;
      this.line = line;
      this.col = col;
    }
  };
  var isDigit = (ch) => ch >= "0" && ch <= "9";
  var isIdentStart = (ch) => ch === "_" || ch >= "A" && ch <= "Z" || ch >= "a" && ch <= "z";
  var isIdentPart = (ch) => isIdentStart(ch) || isDigit(ch);
  var TWO_CHAR_OPS = /* @__PURE__ */ new Set(["==", "!=", ">=", "<=", "+=", "=>"]);
  var ONE_CHAR_OPS = /* @__PURE__ */ new Set([">", "<", "=", "+", "-", "*", "/"]);
  var PUNCT = /* @__PURE__ */ new Set(["{", "}", "(", ")", ",", ";", ":", "."]);
  function tokenize(src) {
    const s = String(src);
    const tokens = [];
    let i = 0, line = 1, col = 1;
    const advance = (n = 1) => {
      for (let k = 0; k < n; k++) {
        if (s[i] === "\n") {
          line++;
          col = 1;
        } else {
          col++;
        }
        i++;
      }
    };
    while (i < s.length) {
      const ch = s[i];
      if (ch === " " || ch === "	" || ch === "\r" || ch === "\n") {
        advance();
        continue;
      }
      if (ch === "/" && s[i + 1] === "/" || ch === "#") {
        while (i < s.length && s[i] !== "\n") advance();
        continue;
      }
      const startLine = line, startCol = col;
      if (ch === '"' || ch === "'") {
        const quote = ch;
        advance();
        let value = "";
        while (i < s.length && s[i] !== quote) {
          if (s[i] === "\\" && i + 1 < s.length) {
            advance();
            value += s[i];
            advance();
          } else {
            value += s[i];
            advance();
          }
        }
        if (i >= s.length) throw new DslError("Unterminated string", startLine, startCol);
        advance();
        tokens.push({ type: "string", value, line: startLine, col: startCol });
        continue;
      }
      if (isDigit(ch)) {
        let intPart = "";
        while (i < s.length && isDigit(s[i])) {
          intPart += s[i];
          advance();
        }
        if ((s[i] === "d" || s[i] === "D") && isDigit(s[i + 1])) {
          advance();
          let sides = "";
          while (i < s.length && isDigit(s[i])) {
            sides += s[i];
            advance();
          }
          if (parseInt(intPart) > MAX_DICE || parseInt(sides) > MAX_SIDES) throw new DslError(`A dice literal has at most ${MAX_DICE} dice of at most ${MAX_SIDES} sides`, startLine, startCol);
          tokens.push({ type: "dice", count: parseInt(intPart), sides: parseInt(sides), line: startLine, col: startCol });
        } else {
          tokens.push({ type: "number", value: parseInt(intPart), line: startLine, col: startCol });
        }
        continue;
      }
      if (isIdentStart(ch)) {
        let value = "";
        while (i < s.length && isIdentPart(s[i])) {
          value += s[i];
          advance();
        }
        tokens.push({ type: "ident", value, line: startLine, col: startCol });
        continue;
      }
      if (PUNCT.has(ch)) {
        advance();
        tokens.push({ type: "punct", value: ch, line: startLine, col: startCol });
        continue;
      }
      const two = s.substr(i, 2);
      if (TWO_CHAR_OPS.has(two)) {
        advance(2);
        tokens.push({ type: "op", value: two, line: startLine, col: startCol });
        continue;
      }
      if (ONE_CHAR_OPS.has(ch)) {
        advance();
        tokens.push({ type: "op", value: ch, line: startLine, col: startCol });
        continue;
      }
      throw new DslError(`Unexpected character '${ch}'`, startLine, startCol);
    }
    tokens.push({ type: "eof", value: null, line, col });
    return tokens;
  }

  // api/lib/dsl/typed-modifiers.mjs
  var SHIP_STATS = [
    "speed",
    "manoeuvrability",
    "detection",
    "armour",
    "turrets",
    "integrity",
    "shields",
    "morale",
    "population",
    "power",
    "space",
    "crew_rating",
    "attack_craft_rating"
  ];
  var ATTACK_FIELDS = ["bs", "damage", "range", "hits", "crit", "strength"];
  var LOSS_POOLS = ["morale", "population", "integrity"];
  var ARCS = ["prow", "port", "starboard", "aft", "dorsal", "keel"];
  var RELATION_ARCS = ["prow", "port", "starboard", "aft"];
  var REGISTER_KINDS = {
    skill: "a skill or characteristic a test() names",
    ship_action: "a ship action an action() names",
    objective: "an Endeavour objective type an achievement() names",
    circumstance: "a circumstance an in() condition names",
    toggle: "a switch a toggle() condition names",
    table: "a rollable table a table() names",
    weapon_type: "a ship weapon type an attack() may be limited to",
    loss_cause: "a cause a loss() may be limited to",
    role: "a crew role a `for role()` receiver names",
    counter: "a number a ship keeps in play (`set counter`, counter())",
    status: "a status a ship may have in play"
  };
  var COUNTER_RESETS = ["never", "round"];
  var TARGET_KINDS = {
    stat: { min: 1, max: 1, args: [{ fixed: SHIP_STATS, what: "ship stat" }] },
    test: { min: 1, max: 2, args: [{ register: "skill" }, { free: "a specialisation" }] },
    action: { min: 1, max: 1, args: [{ register: "ship_action" }] },
    attack: { min: 1, max: 2, args: [{ fixed: ATTACK_FIELDS, what: "attack field" }, { register: "weapon_type" }] },
    achievement: { min: 1, max: 1, args: [{ register: "objective" }] },
    loss: { min: 1, max: 2, args: [{ fixed: LOSS_POOLS, what: "pool" }, { register: "loss_cause" }] },
    table: { min: 1, max: 1, args: [{ register: "table" }] }
  };
  var RECEIVER_KINDS = {
    ship: null,
    crew: null,
    squadrons: null,
    role: { register: "role" },
    allies: { number: true },
    enemies: { number: true },
    ships: { number: true, optional: true },
    other_ships: { number: true, optional: true }
  };
  var DEFAULT_GROUP = {
    stat: "Ship stats",
    test: "Crew tests",
    action: "Ship actions",
    attack: "Weapon attacks",
    achievement: "Achievement Points",
    loss: "Losses",
    table: "Rollable tables"
  };
  var titled = (s) => String(s).replace(/_/g, " ").replace(/\b[a-z]/g, (c) => c.toUpperCase());
  var Registers = class {
    constructor() {
      this.kinds = new Map(Object.keys(REGISTER_KINDS).map((k) => [k, /* @__PURE__ */ new Map()]));
    }
    /** Add the `register` declarations of a parsed Program (same id twice: the first label wins). */
    add(program) {
      for (const r of program?.registers ?? []) {
        const m = this.kinds.get(r.kind);
        for (const e of r.entries) if (!m.has(e.id)) m.set(e.id, {
          id: e.id,
          label: e.label ?? titled(e.id),
          ...e.default !== void 0 ? { default: e.default } : {},
          ...e.reset ? { reset: e.reset } : {}
        });
      }
      return this;
    }
    get(kind, id) {
      return this.kinds.get(kind)?.get(id) ?? null;
    }
    /** Plain data, for a consumer: { skill: [{id, label}], … } (empty kinds left out). */
    toJSON() {
      return Object.fromEntries([...this.kinds].filter(([, m]) => m.size).map(([k, m]) => [k, [...m.values()]]));
    }
  };
  function near(id, names) {
    const k = String(id).toLowerCase().replace(/[^a-z0-9]/g, "");
    const hit = names.find((n) => n.toLowerCase().replace(/[^a-z0-9]/g, "") === k) ?? names.find((n) => n.toLowerCase().startsWith(k.slice(0, 4)) && Math.abs(n.length - String(id).length) <= 2);
    return hit ? ` Did you mean "${hit}"?` : "";
  }
  function checkFixed(value, list, what, where) {
    if (!list.includes(value)) throw new DslError(`Unknown ${what} "${value}" in ${where} (one of: ${list.join(", ")}).${near(value, list)}`, where.line, where.col);
  }
  function checkRegistered(registers, kind, id, where) {
    if (registers.get(kind, id)) return;
    const names = [...registers.kinds.get(kind).keys()];
    throw new DslError(`"${id}" is not a registered ${kind} in ${where} \u2014 ${names.length ? `known: ${names.slice(0, 12).join(", ")}${names.length > 12 ? ", \u2026" : ""}.` : `no file declares any (add: register ${kind} { "${id}" }).`}${near(id, names)}`, where.line, where.col);
  }
  var whereOf = (rule) => ({ line: rule.line, col: rule.col, toString: () => `rule "${rule.name}"` });
  function checkTarget(t, registers, where) {
    if (t.kind === "incoming") return checkTarget(t.of, registers, where);
    const def = TARGET_KINDS[t.kind];
    t.args.forEach((a, i) => {
      const how = def.args[i];
      if (how.fixed) checkFixed(a, how.fixed, how.what, where);
      else if (how.register) checkRegistered(registers, how.register, a, where);
    });
  }
  function checkTypedAction(a, registers, rule) {
    const where = whereOf(rule);
    if (a.action === "note") return;
    checkTarget(a.target, registers, where);
    if (a.receiver?.kind === "role") checkRegistered(registers, "role", a.receiver.name, where);
    if (a.arc !== null && a.arc !== void 0) {
      checkFixed(a.arc, ARCS, "arc", where);
      if (a.target.kind !== "stat" && a.target.kind !== "attack" && a.target.kind !== "incoming") throw new DslError(`'arc' applies to stat() and attack() targets in ${where}`, where.line, where.col);
    }
    if (a.min !== null && a.min !== void 0 && a.target.kind !== "loss") throw new DslError(`'min' applies to loss() targets in ${where}`, where.line, where.col);
  }
  var PLAY_FACTS = /* @__PURE__ */ new Set(["aboard"]);
  var PLAY_CALLS = /* @__PURE__ */ new Set(["in", "undamaged", "status", "below", "arc", "within"]);
  var isCounter = (n) => n.type === "Call" && !n.scope && n.name === "counter";
  var isPlayAtom = (n) => n.type === "Identifier" && !n.scope && PLAY_FACTS.has(n.name) || n.type === "Call" && !n.scope && PLAY_CALLS.has(n.name) || n.type === "Call" && !n.scope && n.name === "toggle" && n.args.length === 1 || n.type === "Comparison" && isCounter(n.left) && classify(n.right) === "build";
  function classify(n) {
    if (!n || typeof n !== "object") return "build";
    if (isPlayAtom(n)) return "play";
    if (isCounter(n)) return "mixed";
    const kids = n.type === "Logical" ? [n.left, n.right] : n.type === "Unary" ? [n.operand] : n.type === "Comparison" || n.type === "Binary" ? [n.left, n.right] : n.type === "Call" ? n.args : [];
    const kinds = new Set(kids.map(classify));
    if (kinds.has("mixed") || kinds.size > 1) return "mixed";
    if (kinds.has("play")) return n.type === "Logical" || n.type === "Unary" && n.op === "not" ? "play" : "mixed";
    return "build";
  }
  var plainNumber = (n) => n?.type === "Number" ? n.value : null;
  function toCondition(n, registers, where) {
    const refuse = (message) => {
      throw new DslError(`${message} in ${where}`, where.line, where.col);
    };
    if (n.type === "Logical") {
      const key = n.op === "and" ? "all" : "any";
      const parts = [toCondition(n.left, registers, where), toCondition(n.right, registers, where)].flatMap((c) => c[key] ? c[key] : [c]);
      return { [key]: parts };
    }
    if (n.type === "Unary") return { not: toCondition(n.operand, registers, where) };
    if (n.type === "Identifier") return { is: n.name };
    const call = n.type === "Comparison" ? n.left : n;
    const arg = call.args[0];
    if (call.name === "within") {
      const range = plainNumber(arg);
      if (call.args.length !== 1 || range === null) refuse("within() takes a number (void units)");
      return { within: range };
    }
    if (call.name === "below") {
      const limit = plainNumber(call.args[1]);
      if (call.args.length !== 2 || arg.type !== "String" || limit === null) refuse("below() takes a pool and a number");
      checkFixed(arg.value, LOSS_POOLS, "pool", where);
      return { below: arg.value, n: limit };
    }
    if (call.args.length !== 1 || arg?.type !== "String") refuse(`${call.name}() takes one quoted name`);
    if (call.name === "counter") {
      const value = plainNumber(n.right);
      if (value === null) refuse("counter() is compared with a plain number");
      checkRegistered(registers, "counter", arg.value, where);
      return { counter: arg.value, op: n.op, n: value };
    }
    if (n.name === "status") {
      checkRegistered(registers, "status", arg.value, where);
      return { status: arg.value };
    }
    if (n.name === "arc") {
      checkFixed(arg.value, RELATION_ARCS, "arc", where);
      return { arc: arg.value };
    }
    if (n.name === "undamaged") return { undamaged: arg.value.trim().toLowerCase(), label: `The ${titled(arg.value.trim())} is not Damaged` };
    if (n.name === "in") {
      checkRegistered(registers, "circumstance", arg.value, where);
      return { in: arg.value, label: registers.get("circumstance", arg.value).label };
    }
    checkRegistered(registers, "toggle", arg.value, where);
    const t = registers.get("toggle", arg.value);
    return { toggle: arg.value, label: t.label, default: !!t.default };
  }
  function liftConditions(when, registers, rule) {
    if (!when) return { when: null, condition: null };
    const where = whereOf(rule);
    const terms = [];
    (function flat(n) {
      if (n.type === "Logical" && n.op === "and") {
        flat(n.left);
        flat(n.right);
      } else terms.push(n);
    })(when);
    const build = [], play = [];
    for (const t of terms) {
      const c = classify(t);
      if (c === "mixed") throw new DslError(`A condition about play (aboard, in(), toggle(), undamaged(), status(), below(), arc(), within()) can only be joined to build-time facts with 'and' in ${where}; a counter is asked as counter("name") >= n`, where.line, where.col);
      (c === "play" ? play : build).push(t);
    }
    const stored = play.map((t) => toCondition(t, registers, where));
    return {
      when: build.length ? build.reduce((l, r) => ({ type: "Logical", op: "and", left: l, right: r })) : null,
      condition: stored.length === 0 ? null : stored.length === 1 ? stored[0] : { all: stored.flatMap((c) => c.all ? c.all : [c]) }
    };
  }
  var usesPlayConditions = (when) => classify(when) !== "build";
  function targetLabel(t, registers = null) {
    const lab = (kind, id) => registers?.get(kind, id)?.label ?? titled(id);
    const [a, b] = t.args ?? [];
    switch (t.kind) {
      case "stat":
        return titled(a);
      case "test":
        return `${lab("skill", a)}${b ? ` (${b})` : ""} tests`;
      case "action":
        return lab("ship_action", a);
      case "attack":
        return `${b ? `${lab("weapon_type", b)} ` : "Ship weapon "}${{ bs: "Ballistic Skill", damage: "damage", range: "range", hits: "hits", crit: "Critical Hit result", strength: "Strength" }[a]}`;
      case "achievement":
        return `${lab("objective", a)} Achievement Points`;
      case "loss":
        return `${{ morale: "Morale damage", population: "Crew Population losses", integrity: "Hull Integrity damage" }[a]}${b ? ` (${lab("loss_cause", b)})` : ""}`;
      case "table":
        return `${lab("table", a)} rolls`;
      case "incoming":
        return `${targetLabel(t.of, registers)} against this ship`;
      default:
        return String(t.kind);
    }
  }
  var RECEIVER_LABEL = { crew: "the crew", squadrons: "its squadrons", allies: "allied ships", enemies: "enemy ships", ships: "all ships", other_ships: "all other ships" };
  var AURA = /* @__PURE__ */ new Set(["allies", "enemies", "ships", "other_ships"]);
  var signedAtoms = (c, negated = false) => {
    if (!c) return [];
    if (c.all || c.any) return (c.all ?? c.any).flatMap((x) => signedAtoms(x, negated));
    return c.not ? signedAtoms(c.not, !negated) : [{ atom: c, negated }];
  };
  var conditionAtoms = (c) => signedAtoms(c).map((x) => x.atom);
  function gateLabel(x, registers) {
    const lab = (kind, id) => registers?.get(kind, id)?.label ?? id;
    if (x.is) return titled(x.is);
    if (x.status) return lab("status", x.status);
    if (x.below) return `${titled(x.below)} ${x.n} or less`;
    if (x.counter) return `${lab("counter", x.counter)} ${x.op} ${x.n}`;
    if (x.arc) return `${titled(x.arc)} arc`;
    if (x.within !== void 0) return `Within ${x.within} void units`;
    return x.label;
  }
  function typedItem(a, { delta, min = null, registers = null }) {
    const t = a.target, inner = t.kind === "incoming" ? t.of : t;
    const target = t.kind === "incoming" ? { kind: "incoming", of: plainTarget(t.of) } : plainTarget(t);
    const atoms = signedAtoms(a.condition);
    const printed = (list) => list.map(({ atom, negated }) => `${negated ? "not " : ""}${gateLabel(atom, registers)}`);
    const gates = printed(atoms.filter((x) => !x.atom.toggle));
    const toggles = printed(atoms.filter((x) => x.atom.toggle));
    const recv = a.receiver && a.receiver.kind !== "ship" ? a.receiver : null;
    return {
      target: a.label ?? targetLabel(t, registers),
      delta,
      set: null,
      text: a.text ?? null,
      core: t.kind === "stat" && !recv ? t.args[0] : null,
      // another receiver's stat is never tallied into this ship's
      group: a.group ?? (t.kind === "incoming" ? "Against this ship" : recv && AURA.has(recv.kind) ? "Auras" : DEFAULT_GROUP[inner.kind]),
      ...a.arc ? { arc: a.arc } : {},
      ...min !== null ? { min } : {},
      ...t.kind === "incoming" ? { against: true } : {},
      ...inner.kind === "action" ? { action: targetLabel(inner, registers) } : {},
      ...gates.length ? { gate: gates.join(", ") } : {},
      ...toggles.length ? { toggle: toggles.join(", ") } : {},
      ...recv ? { receivers: recv.kind === "role" ? registers?.get("role", recv.name)?.label ?? titled(recv.name) : RECEIVER_LABEL[recv.kind] } : {},
      ...recv?.range !== void 0 ? { range: recv.range } : {},
      typed: {
        target,
        for: recv ? { ...recv } : { kind: "ship" },
        ...a.condition ? { when: a.condition } : {},
        ...a.dice ? { dice: { ...a.dice } } : {},
        ...a.per ? { per: a.per } : {}
      }
    };
  }
  var plainTarget = (t) => ({ kind: t.kind, name: t.args[0], ...t.args[1] !== void 0 ? { [SECOND_ARG[t.kind]]: t.args[1] } : {} });
  var SECOND_ARG = { test: "spec", attack: "weapon", loss: "cause" };
  var COMPARE = {
    "==": (a, b) => a === b,
    "!=": (a, b) => a !== b,
    ">": (a, b) => a > b,
    "<": (a, b) => a < b,
    ">=": (a, b) => a >= b,
    "<=": (a, b) => a <= b
  };
  var ifNumber = (value, test) => Number.isFinite(value) ? test(value) : null;
  function evalCondition(c, state = {}) {
    if (!c) return true;
    if (c.all) {
      let out = true;
      for (const x of c.all) {
        const v = evalCondition(x, state);
        if (v === false) return false;
        if (v === null) out = null;
      }
      return out;
    }
    if (c.any) {
      let out = false;
      for (const x of c.any) {
        const v = evalCondition(x, state);
        if (v === true) return true;
        if (v === null) out = null;
      }
      return out;
    }
    if (c.not) {
      const v = evalCondition(c.not, state);
      return v === null ? null : !v;
    }
    if (c.is) return typeof state[c.is] === "boolean" ? state[c.is] : null;
    if (c.in) return Array.isArray(state.circumstances) ? state.circumstances.includes(c.in) : null;
    if (c.undamaged) return Array.isArray(state.damaged) ? !state.damaged.some((d2) => String(d2).trim().toLowerCase() === c.undamaged) : null;
    if (c.toggle) {
      const v = state.toggles?.[c.toggle] ?? state.toggles?.[c.label];
      return typeof v === "boolean" ? v : !!c.default;
    }
    if (c.status) return Array.isArray(state.statuses) ? state.statuses.some((s) => normName(s?.name ?? s) === normName(c.status)) : null;
    if (c.below) return ifNumber(state.pools?.[c.below]?.cur, (cur) => cur <= c.n);
    if (c.counter) return state.counters ? ifNumber(Object.hasOwn(state.counters, c.counter) ? state.counters[c.counter] : 0, (v) => COMPARE[c.op](v, c.n)) : null;
    if (c.arc) return typeof state.arc === "string" ? state.arc === c.arc : null;
    if (c.within !== void 0) return ifNumber(state.distance, (d2) => d2 <= c.within);
    return null;
  }
  var sameTarget = (have, want) => have.kind === want.kind && have.name === want.name && (have.spec === void 0 || have.spec === want.spec) && (have.weapon === void 0 || have.weapon === want.weapon) && (have.cause === void 0 || have.cause === want.cause);
  function selectModifiers(modifiers, query, state = {}) {
    const flat = (modifiers ?? []).flatMap((m) => Array.isArray(m?.parsed) ? m.parsed.map((p) => ({ ...p, source: m.source ?? null, text: m.text ?? null })) : [m]);
    const want = { kind: query.kind, name: query.name, spec: query.spec, weapon: query.weapon, cause: query.cause };
    const recv = typeof query.receiver === "object" && query.receiver ? { kind: "role", name: query.receiver.role } : { kind: query.receiver ?? "ship" };
    const entries = [], undecided = [];
    for (const p of flat) {
      const t = p?.typed;
      if (!t) continue;
      const incoming = t.target.kind === "incoming";
      if (incoming !== !!query.incoming) continue;
      if (!sameTarget(incoming ? t.target.of : t.target, want)) continue;
      if (t.for.kind !== recv.kind || recv.kind === "role" && t.for.name !== recv.name) continue;
      if (t.for.range !== void 0 && typeof state.distance === "number" && state.distance > t.for.range) continue;
      if (p.arc && query.arc && p.arc !== query.arc) continue;
      const v = evalCondition(t.when, state);
      if (v === true) entries.push(p);
      else if (v === null) undecided.push(p);
    }
    const mins = entries.map((p) => p.min).filter((x) => typeof x === "number");
    return {
      entries,
      undecided,
      total: entries.reduce((a, p) => a + (t_(p).dice ? 0 : Number(p.delta) || 0), 0),
      dice: entries.filter((p) => t_(p).dice).map((p) => t_(p).dice),
      min: mins.length ? Math.max(...mins) : null
    };
  }
  var t_ = (p) => p.typed;

  // api/lib/actions.mjs
  var ACTIONS = {
    "Standard Attack": { type: "Half", subtypes: ["attack"] },
    "Semi-Auto Burst": { type: "Half", subtypes: ["attack", "ranged"] },
    "Full Auto Burst": { type: "Half", subtypes: ["attack", "ranged"] },
    "All Out Attack": { type: "Full", subtypes: ["attack", "melee"] },
    "Charge": { type: "Full", subtypes: ["attack", "melee"] },
    "Called Shot": { type: "Full", subtypes: ["attack"] },
    // Half Actions in DH2 2e (Table 7-1 p.222; Swift p.225, Lightning p.223)
    "Swift Attack": { type: "Half", subtypes: ["attack", "melee"] },
    "Lightning Attack": { type: "Half", subtypes: ["attack", "melee"] },
    "Suppressing Fire (Semi)": { type: "Full", subtypes: ["attack", "ranged"] },
    "Suppressing Fire (Full)": { type: "Full", subtypes: ["attack", "ranged"] },
    "Defensive Stance": { type: "Full", subtypes: [] },
    "Aim": { type: "Half", subtypes: [] },
    "Parry": { type: "Reaction", subtypes: [] },
    "Dodge": { type: "Reaction", subtypes: [] }
  };
  var norm = (name) => String(name ?? "").toLowerCase().replace(/[\s_-]+/g, "");
  var byName = (name) => {
    const k = norm(name);
    for (const [n, meta] of Object.entries(ACTIONS)) if (norm(n) === k) return meta;
    return null;
  };
  function registerActions(list = []) {
    for (const a of list) if (a && a.name) ACTIONS[a.name] = { type: a.type, subtypes: a.subtypes ?? [] };
  }
  var availableActions = () => Object.keys(ACTIONS).sort();
  var actionType = (name) => byName(name)?.type ?? "";
  var isReaction = (name) => byName(name)?.type === "Reaction";
  var actionSubtypes = (name) => byName(name)?.subtypes ?? [];
  var actionHasSubtype = (name, subtype) => actionSubtypes(name).some((s) => norm(s) === norm(subtype));
  var isAction = (current, name) => norm(current) === norm(name);

  // api/lib/dsl/vocabulary.mjs
  var num = (x) => Number(x) || 0;
  var nameOf = (x) => x && typeof x === "object" ? String(x.name ?? "") : String(x ?? "");
  var hasNamed = (list, name) => (list ?? []).some((x) => normName(nameOf(x)).startsWith(normName(name)));
  var findNamed = (list, name) => (list ?? []).find((x) => normName(nameOf(x)).startsWith(normName(name)));
  var SCOPE_NAMES = ["attacker", "target", "weapon", "opposing_weapon", "ship", "component", "source", "change", "relation"];
  var FACT_DEFS = [
    // --- weapon / actor ------------------------------------------------------
    { name: "is_melee", type: "bool", summary: "The attack is a melee attack.", scopes: {
      attacker: (c) => !!c.isMelee,
      weapon: (c) => !!c.isMelee
    } },
    { name: "is_ranged", type: "bool", summary: "The attack is a ranged attack.", scopes: {
      attacker: (c) => c.isMelee === void 0 ? true : !c.isMelee,
      weapon: (c) => c.isMelee === void 0 ? true : !c.isMelee
    } },
    { name: "pen", type: "number", summary: "The hit's base armour penetration. Meaningful at PENETRATION.", scopes: {
      attacker: (c) => c.pen ?? 0,
      weapon: (c) => c.pen ?? 0
    } },
    { name: "sb", type: "number", summary: "Strength Bonus (tens digit of Strength). Scoped: attacker (default) or target.", scopes: {
      attacker: (c) => c.strengthBonus ?? Math.floor(num(c.characteristics?.s) / 10),
      target: (c) => c.target?.strengthBonus ?? Math.floor(num(c.target?.strength) / 10)
    } },
    { name: "tb", type: "number", summary: "Toughness Bonus (tens digit of Toughness). Scoped: attacker (default) or target.", scopes: {
      attacker: (c) => c.toughnessBonus ?? Math.floor(num(c.characteristics?.t) / 10),
      target: (c) => c.target?.toughnessBonus ?? Math.floor(num(c.target?.toughness) / 10)
    } },
    { name: "bs_bonus", type: "number", summary: "Ballistic Skill bonus (tens digit of BS).", scopes: {
      attacker: (c) => Math.floor(num(c.characteristics?.bs) / 10)
    } },
    { name: "ws_bonus", type: "number", summary: "Weapon Skill bonus (tens digit of WS).", scopes: {
      attacker: (c) => Math.floor(num(c.characteristics?.ws) / 10)
    } },
    // --- test / outcome ------------------------------------------------------
    { name: "roll", type: "number", summary: "The d100 to-hit roll (1\u2013100). Available from POST_ROLL onward.", scopes: {
      attacker: (c) => c.test?.roll ?? c.roll ?? 0
    } },
    { name: "dos", type: "number", summary: "Degrees of Success on the to-hit test (0 on a miss).", scopes: {
      attacker: (c) => c.test?.dos ?? c.dos ?? 0
    } },
    { name: "dof", type: "number", summary: "Degrees of Failure on the to-hit test (0 on a hit).", scopes: {
      attacker: (c) => c.test?.dof ?? c.dof ?? 0
    } },
    { name: "success", type: "bool", summary: "Whether the to-hit test passed. Available from POST_ROLL onward.", scopes: {
      attacker: (c) => c.test?.success ?? c.success ?? false
    } },
    // --- weapon mechanic / craftsmanship -------------------------------------
    { name: "jam_threshold", type: "number", summary: "A ranged weapon jams on a roll greater than this (default 96 \u2192 jams on 97+). Adjusted by Reliable/Unreliable and craftsmanship; 100 = never jams.", scopes: {
      attacker: (c) => c.jamThreshold ?? 96,
      weapon: (c) => c.jamThreshold ?? 96
    } },
    { name: "craftsmanship", type: "string", summary: `Craftsmanship: "Poor", "Common", "Good", or "Best". Scopes: attacker/weapon (the weapon); component (ship_build.COMPONENTS: the part's Component Craftsmanship, Battlefleet Koronus \u2014 an Into the Storm upgrade's quality reads here too; "Common" when it has none. Was component.quality, renamed GM 2026-12-21).`, scopes: {
      attacker: (c) => c.craftsmanship ?? "Common",
      weapon: (c) => c.craftsmanship ?? "Common",
      component: (c) => {
        const q = String(c.part?.craftsmanship ?? c.part?.quality ?? "").trim().toLowerCase();
        return q ? q[0].toUpperCase() + q.slice(1) : "Common";
      }
    } },
    // --- action context -------------------------------------------------------
    { name: "action", type: "string", summary: 'The current action name, e.g. "Standard Attack", "Called Shot", "Parry", "Dodge" \u2014 set in every flow including reactions.', scopes: {
      attacker: (c) => c.action ?? ""
    } },
    { name: "test_name", type: "string", summary: `The generic test's name/tag in the test.* pipeline (e.g. "Fear", "Athletics", "Acquisition") \u2014 "" outside it. Gate test-affecting rules on it: when test_name == "Fear" \u2026`, scopes: {
      attacker: (c) => c.testName ?? ""
    } },
    { name: "action_type", type: "string", summary: `The current action's type: "Half" | "Full" | "Reaction" | "Free" (from the Actions taxonomy), or "" if unknown.`, scopes: {
      attacker: (c) => actionType(c.action)
    } },
    { name: "is_attack", type: "bool", summary: 'The current action carries the "attack" subtype (the key designation, e.g. Standard Attack, Charge). Used by Defensive (-10 to attacks) and many others.', scopes: {
      attacker: (c) => actionHasSubtype(c.action, "attack")
    } },
    { name: "range", type: "string", nullable: ["relation"], summary: 'The range band, e.g. "Short Range", "Point Blank", "Melee". Scope relation: the distance to the other ship in void units, a number; null when it is not known.', scopes: {
      attacker: (c) => c.rangeBand ?? "",
      relation: (c) => c.relation?.range ?? null
    } },
    { name: "aim", type: "number", summary: "Aim bonus value applied (0 = none, 10 = half, 20 = full).", scopes: {
      attacker: (c) => c.aimValue ?? 0
    } },
    { name: "half_aim", type: "bool", summary: 'Aiming as a Half Action (Aim dropdown = Half, or a "Half Aim" status). The aim bonus is +10.', scopes: {
      attacker: (c) => c.aimValue === 10 || hasNamed(c.statuses, "Half Aim")
    } },
    { name: "full_aim", type: "bool", summary: 'Aiming as a Full Action (Aim dropdown = Full, or a "Full Aim" status). The aim bonus is +20.', scopes: {
      attacker: (c) => c.aimValue === 20 || hasNamed(c.statuses, "Full Aim")
    } },
    { name: "location", type: "string", summary: 'The current hit location (e.g. "Head"). Meaningful in the per-hit damage stages. Scope component (ship_build): where the part is fitted ("prow", "essential", "hull", \u2026).', scopes: {
      attacker: (c) => c.location ?? "",
      component: (c) => String(c.part?.location ?? "")
    } },
    { name: "damage_type", type: "string", summary: "The weapon damage type: Impact, Energy, Explosive, or Rending (rules may override it, e.g. Sanctified \u2192 Holy).", scopes: {
      attacker: (c) => c.damageType ?? "",
      weapon: (c) => c.damageType ?? ""
    } },
    { name: "hit_index", type: "number", summary: "Zero-based index of the current hit in a multi-hit attack.", scopes: {
      attacker: (c) => c.hitIndex ?? 0
    } },
    // --- per-hit target outcome (ON_HIT) --------------------------------------
    { name: "damage_dealt", type: "number", summary: "This hit's total damage (before soak). Meaningful at ON_HIT.", scopes: {
      attacker: (c) => c.damageDealt ?? 0
    } },
    { name: "wounds", type: "number", summary: "Wounds this hit inflicted after soak. Meaningful at ON_HIT.", scopes: {
      attacker: (c) => c.woundsInflicted ?? 0
    } },
    // --- target-only bases (reachable via target.* or the legacy aliases) -----
    { name: "armour", type: "number", summary: "The struck location's current Armour Points (base AP minus any already corroded this attack; 0 if unarmoured). Read at ON_HIT. Scope: target.", scopes: {
      target: (c) => c.targetArmour ?? num(c.target?.armour)
    } },
    { name: "unnatural_toughness", type: "number", summary: "The target's Unnatural Toughness bonus (added to TB when soaking; Felling reduces it). 0 if none. Scope: target.", scopes: {
      target: (c) => num(c.target?.unnaturalToughness)
    } },
    // --- opposing weapon (Parry context) --------------------------------------
    { name: "present", type: "bool", summary: "In a Parry, an opposing (attacking) weapon was supplied (the engagement provides it). Scope: opposing_weapon. Guards Power Field on a bare /api/parry test.", scopes: {
      opposing_weapon: (c) => !!c.opposingProvided
    } },
    // --- psyker (Force weapons — static half; the Focus Power rider is Phase 6) --
    { name: "psy_rating", type: "number", summary: "The attacker's psy rating (from attacker.psyRating; 0 = not a psyker). Force weapons add it to damage and penetration in a psyker's hands (p.145).", scopes: {
      attacker: (c) => Number(c.psyRating) || 0
    } },
    { name: "is_psyker", type: "bool", summary: "The attacker has a psy rating > 0.", scopes: {
      attacker: (c) => (Number(c.psyRating) || 0) > 0
    } },
    // --- power.* pipeline (Phase 6): the Focus Power flow ---------------------
    { name: "effective_psy_rating", type: "number", summary: "power.*: the psy rating the power manifests at \u2014 the psyker's chosen strength (\u2264 base, or above it when pushing) plus any rule bonuses (`set effective_psy_rating += \u2026`) minus the sustaining reduction. 0 outside the power pipeline.", scopes: {
      attacker: (c) => num(c.finalPsyRating)
    } },
    { name: "push", type: "number", summary: "power.*: points the chosen effective psy rating exceeds the base rating (0 = not pushing). Each point is \u221210 on the Focus Power test (p.194).", scopes: {
      attacker: (c) => num(c.push)
    } },
    { name: "is_pushing", type: "bool", summary: "power.*: the psyker is pushing (effective psy rating above base) \u2014 Phenomena trigger on anything but doubles (p.194).", scopes: {
      attacker: (c) => num(c.push) > 0
    } },
    { name: "psyker_class", type: "string", summary: `power.*: the psyker's class per Table 6\u20131 (p.195): "bound" (sanctioned), "unbound" (wyrds, unsanctioned), "daemonic". "" outside the power pipeline.`, scopes: {
      attacker: (c) => c.psykerClass ?? ""
    } },
    { name: "sustained", type: "number", summary: "power.*: how many powers the psyker is currently sustaining (p.198).", scopes: {
      attacker: (c) => num(c.sustained)
    } },
    { name: "power_name", type: "string", summary: 'power.*: the name of the power being manifested (e.g. "Smite", "Force Weapon"). Prefer is_power("\u2026") for spelling-blind matching.', scopes: {
      attacker: (c) => c.powerName ?? ""
    } },
    { name: "is_doubles", type: "bool", summary: "power.POST_ROLL onward: the Focus Power d100 came up doubles (tens = ones; 100 counts). The normal Phenomena trigger.", scopes: {
      attacker: (c) => !!c.doubles
    } },
    { name: "phenomena", type: "bool", summary: "power.POST_ROLL onward: Psychic Phenomena are (currently) going to be rolled. Rules may `flag phenomena` / `flag no_phenomena` at POST_ROLL to override.", scopes: {
      attacker: (c) => !!c.phenomenaTriggered
    } },
    { name: "phenomena_roll", type: "number", summary: "power.PHENOMENA onward: the modified Table 6\u20132 result (75+ = Perils). 0 if none.", scopes: {
      attacker: (c) => num(c.phenomenaRoll)
    } },
    { name: "perils_roll", type: "number", summary: "power.PERILS onward: the modified Table 6\u20133 result. 0 if none.", scopes: {
      attacker: (c) => num(c.perilsRoll)
    } },
    { name: "opposed_won", type: "bool", summary: "power.EFFECT (opposed powers): the psyker passed AND out-degreed the resister (p.195). False for unopposed powers.", scopes: {
      attacker: (c) => !!c.opposedWon
    } },
    { name: "opposed_dos", type: "number", summary: "power.EFFECT (opposed powers): the resister's degrees of success (0 on a failed resist).", scopes: {
      attacker: (c) => num(c.opposedDos)
    } },
    // --- combat state ----------------------------------------------------------
    { name: "dual_wielding", type: "bool", summary: 'Wielding two weapons this turn \u2014 the "DualWield (main hand)" configuration, or the legacy combat.dualWielding flag.', scopes: {
      attacker: (c) => !!c.combat?.dualWielding || hasNamed(c.configs ?? c.firingModes, "DualWield (main hand)")
    } },
    { name: "firing_offhand", type: "bool", summary: 'This attack uses the off-hand weapon \u2014 the "DualWield (off-hand)" configuration, or the legacy combat.firingOffhand flag.', scopes: {
      attacker: (c) => !!c.combat?.firingOffhand || hasNamed(c.configs ?? c.firingModes, "DualWield (off-hand)")
    } },
    { name: "firing_both", type: "bool", summary: "Firing both weapons this turn (set via combat.firingBoth).", scopes: {
      attacker: (c) => !!c.combat?.firingBoth
    } },
    { name: "system", type: "string", summary: 'The rule system in force ("dh2", "rt1", "rt2"): the policy object the request selected (POLICIES, lib/policies.mjs). Gate behaviour that differs between lines on it.', scopes: {
      attacker: (c) => String(c.system ?? "dh2")
    } },
    // --- ship_build pipeline (RT voidships): the part being read and the ship --
    { name: "working", type: "bool", summary: "ship_build.COMPONENTS: the part is working: not Disabled (GM ruling V39, 2026-12-21 \u2014 a depressurised or burning part still works; RT Core p.223). Stat effects need NOT gate on it: the engine counts a broken part's contributions in the nominal line and leaves them out of the current one. Use it for effects that exist only while broken (or only while working, in both lines). Scope: component.", scopes: {
      component: (c) => c.part?.working !== false && !partDisabled(c.part)
    } },
    { name: "state", type: "string", summary: `ship_build: the part's Component State on the RT Core ladder (p.222): "intact", "unpowered", "damaged" or "destroyed" (worse replaces better). Depressurised and On fire are separate flags. Scope: component.`, scopes: {
      component: (c) => partState(c.part)
    } },
    { name: "disabled", type: "bool", summary: 'ship_build: the part is Disabled \u2014 set directly (BFK p.115: "stopped working for some reason, and must be repaired") or automatically while it is unpowered, damaged or destroyed (GM ruling V39). Scope: component.', scopes: {
      component: (c) => partDisabled(c.part)
    } },
    { name: "depressurised", type: "bool", summary: "ship_build: the part is depressurised (RT Core p.223). A flag beside the ladder: the part still works for crew in void-suits. Scope: component.", scopes: {
      component: (c) => !!c.part?.depressurised
    } },
    { name: "on_fire", type: "bool", summary: "ship_build: the part is on fire (RT Core p.223). A flag beside the ladder, like depressurised (GM ruling V40); any burning part puts the ship under the Fire Aboard condition. Scope: component.", scopes: {
      component: (c) => !!c.part?.onFire
    } },
    { name: "variable", type: "number", summary: "ship_build.COMPONENTS: the part's variable amount (e.g. Power allocated to Field Bracing); 0 if none \u2014 check component.has_variable. Scope: component.", scopes: {
      component: (c) => num(c.part?.variable)
    } },
    { name: "has_variable", type: "bool", summary: "ship_build.COMPONENTS: the part has a variable amount set. Scope: component.", scopes: {
      component: (c) => c.part?.variable !== void 0 && c.part?.variable !== null
    } },
    { name: "house_rules", type: "bool", summary: "ship_build: the campaign's house rules are switched on for this stat line. Scope: ship.", scopes: {
      ship: (c) => !!c.ship?.houseRules
    } },
    { name: "has_hull", type: "bool", summary: "ship_build: the ship has a hull with a stat block (else hull stats are unknown and stay blank). Scope: ship.", scopes: {
      ship: (c) => !!c.ship?.hull?.stats
    } },
    { name: "first_only", type: "bool", summary: "ship_build.MODIFIERS: this source keeps only the first modifier its text gives (a card ability, a printed modifier line). Scope: component.", scopes: {
      component: (c) => !!c.part?.firstOnly
    } },
    { name: "is_hull", type: "bool", summary: "ship_build: the part is the hull itself. Scope: component.", scopes: {
      component: (c) => !!c.part?.isHull
    } },
    { name: "in_weapon_slot", type: "bool", summary: "ship_build: the part is fitted in a weapon slot (prow, dorsal, port, starboard, keel, aft). Scope: component.", scopes: {
      component: (c) => ["prow", "dorsal", "port", "starboard", "keel", "aft"].includes(c.part?.location)
    } },
    { name: "category", type: "string", summary: "ship_build: the hull class letter \u2014 T, R, F, LC, C, BC, GC, or U (unknown). Scope: ship.", scopes: {
      ship: (c) => String(c.ship?.category ?? "U")
    } },
    { name: "template", type: "bool", summary: "ship_build: the ship is a template \u2014 a design whose choices may stay open (choose-from weapons, a faction rule to pick), not one built ship. Scope: ship.", scopes: {
      ship: (c) => !!c.ship?.template
    } },
    { name: "hull_name", type: "string", summary: `ship_build: the ship's hull as it names it ("Kestrel-class Frigate"); "" if none. Scope: ship.`, scopes: {
      ship: (c) => String(c.ship?.hull?.label ?? "")
    } },
    { name: "hull_record", type: "string", summary: `ship_build: the hull record's name; "" if none. Scope: ship.`, scopes: {
      ship: (c) => String(c.ship?.hull?.name ?? "")
    } },
    { name: "has_capacity", type: "bool", summary: "ship_build: the hull record prints a Weapon Capacity. Scope: ship.", scopes: {
      ship: (c) => !!c.ship?.hull?.capacity
    } },
    { name: "capacity_printed", type: "string", summary: `ship_build: the hull's Weapon Capacity as printed ("Prow 1, Port 1, Starboard 1"). Scope: ship.`, scopes: {
      ship: (c) => String(c.ship?.hull?.capacityPrinted ?? "")
    } },
    { name: "fire_aboard", type: "bool", summary: "ship_build: the ship condition Fire Aboard holds \u2014 some part is on fire, or (simplified rules, BFK p.115) the condition was set on the ship itself (GM ruling V40). Scope: ship.", scopes: {
      ship: (c) => shipConditions(c.ship).includes("Fire Aboard")
    } },
    { name: "simplified_rules", type: "bool", summary: "ship_build: the ship uses BFK's simplified NPC rules (p.114\u2013115): Fire Aboard is a ship condition with its own effects and components do not catch fire. Scope: ship.", scopes: {
      ship: (c) => !!c.ship?.simplifiedRules
    } },
    { name: "faction", type: "string", summary: `ship_build: the vessel's Faction tag ("Imperium", "Ork", \u2026; "" if none). Special rules attached to a faction apply to every vessel with that tag. Scope: ship.`, scopes: {
      ship: (c) => String(c.ship?.faction ?? "")
    } },
    { name: "variant", type: "string", summary: 'ship_build: the hull classes of the profile (variant) the part is fitted as, e.g. "transport" or "cruiser,battlecruiser"; "" if unknown. Scope: component.', scopes: {
      component: (c) => (Array.isArray(c.part?.variant) ? c.part.variant : String(c.part?.variant ?? "").split(",")).map(classWord).filter(Boolean).join(",")
    } },
    { name: "type", type: "string", summary: `ship_build: the part's component type ("Void Shields", "Plasma Drive", "Macrobattery", \u2026; "" if unknown). Scope: component.`, scopes: {
      component: (c) => String(c.part?.type ?? c.part?.role ?? "")
    } },
    { name: "hull_class", type: "string", summary: 'ship_build: the hull class ("transport", "raider", "frigate", "light_cruiser", "cruiser", \u2026; "" if unknown). Scope: ship.', scopes: {
      ship: (c) => String(c.ship?.hull?.hullClass ?? "")
    } },
    // --- a ship in play (ship_change.*, upkeep.ROUND_*): the change in hand and the other ship ---
    { name: "kind", type: "string", summary: 'ship_change: what the change is: "lose", "restore", "component", "status", "clear_status" or "counter"; "" when there is none. Scope: change.', scopes: {
      change: (c) => String(c.change?.kind ?? "")
    } },
    { name: "pool", type: "string", summary: `ship_change: the pool a loss or restore changes ("integrity", "population", "morale"); "" for other changes. Scope: change. (The function pool("\u2026") reads a pool's value.)`, scopes: {
      change: (c) => String(c.change?.pool ?? "")
    } },
    { name: "amount", type: "number", summary: "ship_change: how much is lost or restored; at AFTER, what was applied. 0 for other changes. Scope: change.", scopes: {
      change: (c) => num(c.change?.amount)
    } },
    { name: "cause", type: "string", summary: 'ship_change: the cause a loss names (`lose morale 2 cause "fire"`); "" if none. Scope: change.', scopes: {
      change: (c) => String(c.change?.cause ?? "")
    } },
    { name: "to", type: "string", summary: `ship_change: what the change leads to: the component's new state ("damaged") or the flag it gains ("on_fire"), or the name of the status or counter; "" if none of these. A status and a counter may share a name, so test change.kind too: change.kind == "counter" and change.to == "hits". Scope: change.`, scopes: {
      change: (c) => String(c.change?.to ?? "")
    } },
    { name: "flag", type: "string", summary: 'ship_change: the component flag that changes ("on_fire", "depressurised", "disabled"); "" if none. Scope: change.', scopes: {
      change: (c) => String(c.change?.flag ?? "")
    } },
    { name: "gained", type: "bool", summary: 'ship_change: the change raises a component flag (`gains`): change.flag == "on_fire" and change.gained. False when it clears one (`loses`) and for every other change. Scope: change.', scopes: {
      change: (c) => c.change?.gained === true
    } },
    { name: "arc", type: "string", nullable: ["relation"], summary: 'The arc of this ship the other ship is in ("prow", "port", "starboard", "aft"); null when it is not known. Scope: relation.', scopes: {
      relation: (c) => c.relation?.arc ?? null
    } },
    { name: "facing", type: "string", nullable: ["relation"], summary: 'The side the other ship turns to this one ("prow", "port", "starboard", "aft"); null when it is not known. Scope: relation.', scopes: {
      relation: (c) => c.relation?.facing ?? null
    } }
  ];
  for (const { scopes } of FACT_DEFS) if (scopes.ship) scopes.source = (c) => scopes.ship({ ship: c.sourceShip });
  var FACT_ALIASES = {};
  var str = (name) => ({ name, kind: "string", optional: false });
  var val = (name) => ({ name, kind: "value", optional: false });
  var opt = (p) => ({ ...p, optional: true });
  var one = (name, names) => ({ ...str(name), oneOf: names, single: true });
  var renderParams = (params) => {
    const req = params.filter((p) => !p.optional);
    const show3 = (p) => p.kind === "string" ? `"${p.name}"` : p.name;
    const tail = params.slice(req.length);
    return `${req.map(show3).join(", ")}${tail.length ? `[, ${tail.map(show3).join(", ")}]` : ""}`;
  };
  var emptyShipFacts = () => ({ builtIns: [], grants: [], componentModifiers: [], actions: [], actionModifiers: [], toggles: [] });
  var factsOf = (c) => c.facts ?? c.ship?.facts ?? null;
  var CLASS_WORDS = { t: "transport", r: "raider", f: "frigate", lc: "light_cruiser", c: "cruiser", bc: "battlecruiser", gc: "grand_cruiser" };
  var SLOT_NAMES = ["prow", "dorsal", "port", "starboard", "keel", "aft", "essential", "supplemental"];
  var slotsOf = (at) => [...new Set(String(at ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean))];
  var MAX_BUILTIN_SLOTS = SLOT_NAMES.length;
  var HULL_CLASSES = ["transport", "raider", "frigate", "light_cruiser", "cruiser", "battlecruiser", "grand_cruiser"];
  var hullRank = (c) => {
    const a = HULL_CLASSES.indexOf(classWord(c.ship?.category ?? ""));
    return a >= 0 ? a : HULL_CLASSES.indexOf(classWord(c.ship?.hull?.hullClass ?? ""));
  };
  var classWord = (x) => {
    const k = String(x).trim().toLowerCase().replace(/[\s-]+/g, "_");
    return CLASS_WORDS[k] ?? k;
  };
  function readToggle(c, label, dflt) {
    const name = String(label);
    const set = c.ship?.toggles ?? {};
    const value = Object.hasOwn(set, name) ? !!set[name] : !!dflt;
    const seen = c.togglesSeen ?? (c.togglesSeen = []);
    if (!seen.some((t) => t.label === name)) seen.push({ label: name, default: !!dflt, value, rule: c.ruleName ?? null });
    return value;
  }
  var COMPONENT_STATES = ["intact", "unpowered", "damaged", "destroyed"];
  function partState(p) {
    const s = String(p?.state ?? "").toLowerCase();
    return COMPONENT_STATES.includes(s) ? s : "intact";
  }
  function partDisabled(p) {
    return !!p?.disabled || ["unpowered", "damaged", "destroyed"].includes(partState(p));
  }
  function shipConditions(ship) {
    const out = [...ship?.conditions ?? []].map(String);
    if (!out.includes("Fire Aboard") && (ship?.parts ?? []).some((p) => p.onFire)) out.push("Fire Aboard");
    return out;
  }
  var statusesOf = (c) => c.statuses ?? c.actor?.statuses ?? c.ship?.statuses;
  var moved = (c, pool, test) => c.change?.pool === pool && typeof c.change.before === "number" && typeof c.change.after === "number" && test(c.change.before, c.change.after);
  function partTags(p) {
    return (p?.originTags ?? p?.origin_tags ?? []).map((t) => String(t).toLowerCase());
  }
  var FUNCTION_DEFS_RAW = [
    { name: "has_quality", params: [str("Name")], returns: "bool", summary: 'Weapon has the named quality. Prefix match \u2014 "Proven (3)" matches has_quality("Proven"). Scopes: attacker/weapon (default) or opposing_weapon (the parried weapon).', scopes: {
      attacker: (c, [n]) => hasQuality(c.qualities, String(n)),
      weapon: (c, [n]) => hasQuality(c.qualities, String(n)),
      opposing_weapon: (c, [n]) => hasQuality(c.opposingQualities, String(n))
    } },
    { name: "quality_level", params: [str("Name"), val("default")], returns: "number", summary: 'Numeric level parsed from a quality like "Proven (3)" \u2192 3; returns default if absent/unnumbered.', scopes: {
      attacker: (c, [n, d2]) => qualityLevel(c.qualities, String(n), d2),
      weapon: (c, [n, d2]) => qualityLevel(c.qualities, String(n), d2),
      opposing_weapon: (c, [n, d2]) => qualityLevel(c.opposingQualities, String(n), d2)
    } },
    { name: "has_talent", params: [str("Name")], returns: "bool", summary: `Character has the named talent (from the attack's talents[] list). Prefix match \u2014 the sub-specialty mechanism: has_talent("Weapon Training") matches every specialization (built-in keywords and user-entered text alike), while has_talent("Weapon Training (Las)") or has_talent("Peer (Occult Scholars)") gates on that one spec.`, scopes: {
      attacker: (c, [n]) => hasNamed(c.talents ?? c.actor?.talents, n)
    } },
    { name: "has_trait", params: [str("Name")], returns: "bool", summary: 'Character/creature has the named DH2.0 trait (from traits[]). Prefix match \u2014 "Brutal Charge (3)" matches has_trait("Brutal Charge"). Scopes: attacker (default) or target (e.g. target.has_trait("Daemonic") \u2014 Sanctified).', scopes: {
      attacker: (c, [n]) => hasNamed(c.traits ?? c.actor?.traits, n),
      target: (c, [n]) => hasNamed(c.target?.traits, n)
    } },
    { name: "trait_level", params: [str("Name"), val("default")], returns: "number", summary: 'Numeric level parsed from a trait like "Brutal Charge (3)" \u2192 3; returns default if absent/unnumbered. Scopes: attacker (default) or target.', scopes: {
      attacker: (c, [n, d2]) => qualityLevel(c.traits, String(n), d2),
      target: (c, [n, d2]) => qualityLevel(c.target?.traits, String(n), d2)
    } },
    { name: "has_condition", params: [str("Name")], returns: "bool", summary: `A named Condition is active on the character (from conditions[] / statuses[]), e.g. "On Fire", "Full Aim", "Stunned". In ship_build it reads the ship's conditions \u2014 whole-ship states: Crippled, and Fire Aboard while any part is on fire (GM rulings V13, V40); for a ship in play also the statuses it has gained.`, scopes: {
      attacker: (c, [n]) => c.ship ? shipConditions(c.ship).some((x) => normName(x) === normName(n)) : hasNamed(c.statuses ?? c.actor?.statuses, n)
    } },
    { name: "has_circumstance", params: [str("Name")], returns: "bool", summary: `A named environmental Circumstance is in effect (from circumstances[]). In ship_build it reads the ship's circumstances (ship.circumstances, set by the GM or, in Foundry, by environmental cues such as auras): conditional effects ("+10 Detection while in orbit") gate on it and count only while it holds. With buildShip({ conditional: true }) a circumstance not in force still lets the branch run, and its contributions are kept as "conditional" (listed, never counted). Replaces the voidship-only situation() (GM 2026-12-21).`, scopes: {
      attacker: (c, [n]) => {
        if (!c.ship) return hasNamed(c.circumstances ?? c.actor?.circumstances, n);
        if ((c.ship.circumstances ?? c.ship.situations ?? []).includes(String(n))) return true;
        if (c.collectConditional) {
          c.pendingCircumstance = String(n);
          return true;
        }
        return false;
      }
    } },
    { name: "circumstance_severity", params: [str("Name"), opt(val("default"))], returns: "number", summary: "Severity of a structured Circumstance in circumstances[] (e.g. the Haywire Field strength 1\u20135), or default.", scopes: {
      attacker: (c, [n, d2]) => findNamed(c.circumstances ?? c.actor?.circumstances, n)?.severity ?? num(d2)
    } },
    { name: "configuration", params: [str("Name")], returns: "bool", summary: 'A per-character Configuration toggle is on (from configs[] / firingModes[]), e.g. configuration("Maximal").', scopes: {
      attacker: (c, [n]) => hasNamed(c.configs ?? c.firingModes, n)
    } },
    { name: "is_action", params: [str("Name")], returns: "bool", summary: 'The current action is the named one (case-insensitive), e.g. is_action("Parry"). Works in every flow including reactions.', scopes: {
      attacker: (c, [n]) => isAction(c.action, n)
    } },
    { name: "is_test", params: [str("Name")], returns: "bool", summary: 'The generic test (test.* pipeline) is the named one, spelling-blind \u2014 is_test("Tech-Use") matches testName "tech_use"/"TechUse". THE way to write "+X to <skill>" item/talent rules: when is_test("Tech-Use") [and <condition>] then add modifier "\u2026" = X.', scopes: {
      attacker: (c, [n]) => normName(c.testName ?? "") === normName(n)
    } },
    { name: "is_power", params: [str("Name")], returns: "bool", summary: 'power.*: the power being manifested is the named one, spelling-blind \u2014 is_power("Force Weapon") gates the Force rider (p.145).', scopes: {
      attacker: (c, name) => normName(c.powerName ?? "") === normName(name)
    } },
    { name: "is_reaction", params: [], returns: "bool", summary: "The current action is a Reaction (Parry, Dodge, \u2026).", scopes: {
      attacker: (c) => isReaction(c.action)
    } },
    { name: "action_subtype", params: [str("Name")], returns: "bool", summary: 'The current action carries the named subtype (declared via `subtype`/`attack` on the action). `is_attack` is shorthand for action_subtype("attack").', scopes: {
      attacker: (c, [n]) => actionHasSubtype(c.action, n)
    } },
    { name: "condition_severity", params: [str("Name"), opt(val("default"))], returns: "number", summary: "Severity of a structured Condition in conditions[] (e.g. Crippled severity), or default.", scopes: {
      attacker: (c, [n, d2]) => findNamed(statusesOf(c), n)?.severity ?? num(d2)
    } },
    { name: "condition_duration", params: [str("Name"), opt(val("default"))], returns: "number", summary: "Remaining duration (rounds) of a structured Condition in conditions[], or default.", scopes: {
      attacker: (c, [n, d2]) => findNamed(statusesOf(c), n)?.duration ?? num(d2)
    } },
    { name: "condition_location", params: [str("Name")], returns: "string", summary: 'Hit location a structured Condition in conditions[] is bound to, or "".', scopes: {
      attacker: (c, [n]) => findNamed(statusesOf(c), n)?.location ?? ""
    } },
    { name: "tens", params: [val("n")], returns: "number", summary: "The tens digit of n, i.e. floor(n / 10).", scopes: {
      attacker: (c, [n]) => Math.floor(num(n) / 10)
    } },
    { name: "is_natural", params: [val("n")], returns: "bool", summary: "True if the d100 roll equals n exactly.", scopes: {
      attacker: (c, [n]) => (c.test?.roll ?? c.roll) === n
    } },
    { name: "chance", params: [val("n")], returns: "bool", summary: 'Rolls a d100 (label "chance" in the roll trace); true when the roll is n or less \u2014 chance(25) is a 25% chance. Every evaluation rolls a new die, and `and` / `or` skip it when the left side already decides.', scopes: {
      attacker: (c, [n]) => d(100, c.rng, "chance") <= num(n)
    } },
    // --- arithmetic helpers (Stage 3 — DH2 p.18: fractions round UP by default) ---
    { name: "ceil", params: [val("n")], returns: "number", summary: "Round n up to the nearest integer.", scopes: {
      attacker: (c, [n]) => Math.ceil(Number(n) || 0)
    } },
    { name: "floor", params: [val("n")], returns: "number", summary: "Round n down to the nearest integer.", scopes: {
      attacker: (c, [n]) => Math.floor(Number(n) || 0)
    } },
    { name: "half", params: [val("n")], returns: "number", summary: "Half of n, rounded UP \u2014 the DH2 default rounding (p.18), e.g. half(3) = 2.", scopes: {
      attacker: (c, [n]) => Math.ceil((Number(n) || 0) / 2)
    } },
    { name: "min", params: [val("a"), val("b")], returns: "number", summary: "The smaller of a and b \u2014 a cap, e.g. min(component.variable * 2, 6).", scopes: {
      attacker: (c, [a, b]) => Math.min(num(a), num(b))
    } },
    { name: "max", params: [val("a"), val("b")], returns: "number", summary: 'The larger of a and b \u2014 a floor, e.g. max(0, stat("armour") - 12).', scopes: {
      attacker: (c, [a, b]) => Math.max(num(a), num(b))
    } },
    { name: "stat", params: [str("Name")], returns: "number", summary: 'ship_build: a ship stat ("armour", "shields", \u2026). At DERIVED, the folded value; before it, the base value. 0 when unknown \u2014 check has_stat.', scopes: {
      attacker: (c, [n]) => num(c.shipStats?.[String(n)])
    } },
    { name: "has_stat", params: [str("Name")], returns: "bool", summary: "ship_build: the ship stat has a value (a hull without a stat block leaves Speed, Armour, \u2026 unknown; Void Shields are known only once a component provides them).", scopes: {
      attacker: (c, [n]) => c.shipStats?.[String(n)] !== null && c.shipStats?.[String(n)] !== void 0
    } },
    { name: "weapons_at", params: [str("Location")], returns: "number", summary: "ship_build: how many parts (not the hull) are fitted at that weapon location.", scopes: {
      attacker: (c, [l]) => (c.ship?.parts ?? []).filter((p) => !p.isHull && p.location === String(l)).length
    } },
    { name: "capacity_at", params: [str("Location")], returns: "number", summary: "ship_build: the hull's Weapon Capacity at that location (0 if none).", scopes: {
      attacker: (c, [l]) => num(c.ship?.hull?.capacity?.[String(l)])
    } },
    { name: "has_role", params: [str("Role")], returns: "bool", summary: 'ship_build: some part fills that essential role ("Plasma Drive", "Void Shields", \u2026; the part\'s `role`).', scopes: {
      attacker: (c, [r]) => (c.ship?.parts ?? []).some((p) => p.role === String(r))
    } },
    { name: "extras_count", params: [str("Kind")], returns: "number", summary: "ship_build: how many of the ship's extras (upgrades, histories, complications) are of that kind.", scopes: {
      attacker: (c, [k]) => (c.ship?.extras ?? []).filter((x) => x.kind === String(k)).length
    } },
    { name: "extras_named", params: [str("Kind")], returns: "list", summary: "ship_build: the names of the ship's extras of that kind (a list; join() makes it text).", scopes: {
      attacker: (c, [k]) => (c.ship?.extras ?? []).filter((x) => x.kind === String(k)).map((x) => x.name)
    } },
    { name: "has_extra", params: [str("Record id")], returns: "bool", summary: 'ship_build: the ship has that extra (upgrade, past history, background, oddity) by record id (extra.ref) \u2014 Hidden Predator: has_extra("core/starship_tables/complications/wolf_in_sheeps_clothing"). Matches on ids, never names.', scopes: {
      attacker: (c, [r]) => (c.ship?.extras ?? []).some((x) => x.ref === String(r))
    } },
    { name: "join", params: [val("list"), str("Separator")], returns: "string", summary: 'The items of a list as text, e.g. join(extras_named("past_history"), ", ").', scopes: {
      attacker: (c, [l, sep]) => (Array.isArray(l) ? l : []).join(String(sep))
    } },
    { name: "has_origin", params: [str("Tag")], returns: "bool", summary: "ship_build: the current part carries the Origin tag (flat tags, GM 2026-12-21: an Adeptus Mechanicus part carries Human, Imperium and Adeptus Mechanicus). Case-blind.", scopes: {
      attacker: (c, [t]) => partTags(c.part).includes(String(t).toLowerCase())
    } },
    { name: "parts_with_origin", params: [str("Tag"), opt(str("Kind"))], returns: "number", summary: 'ship_build: how many parts (not the hull) carry the Origin tag; Kind "weapon" counts only weapon components \u2014 e.g. the Deathskulls check: parts_with_origin("Imperium", "weapon") <= 1.', scopes: {
      attacker: (c, [t, k]) => (c.ship?.parts ?? []).filter((p) => !p.isHull && partTags(p).includes(String(t).toLowerCase()) && (k !== "weapon" || p.isWeapon || ["prow", "dorsal", "port", "starboard", "keel", "aft"].includes(p.location))).length
    } },
    { name: "parts_without_origin", params: [opt(str("Kind"))], returns: "list", summary: `ship_build: the names of the parts (not the hull) whose Origin tags share none of the faction's allowed tags (ship.allowedOrigins); [] when the faction allows anything. Parts with no tags are not judged. Kind "weapon" limits it to weapon components, "other" to the rest.`, scopes: {
      attacker: (c, [k]) => {
        const allowed = (c.ship?.allowedOrigins ?? []).map((x) => String(x).toLowerCase());
        if (!allowed.length) return [];
        return (c.ship?.parts ?? []).filter((p) => !p.isHull && partTags(p).length && !partTags(p).some((t) => allowed.includes(t)) && (!k || (k === "weapon" ? p.isWeapon : !p.isWeapon))).map((p) => p.name);
      }
    } },
    { name: "parts_named", params: [str("Text"), opt(str("Mode"))], returns: "number", summary: 'ship_build: how many parts (not the hull) have the text in their name (case-blind); Mode "working" counts only parts that are not Disabled \u2014 e.g. Cargo Hauler (2): parts_named("Main Cargo Hold", "working") >= 2.', scopes: {
      attacker: (c, [t, m]) => (c.ship?.parts ?? []).filter((p) => !p.isHull && String(p.name ?? "").toLowerCase().includes(String(t).toLowerCase()) && (m !== "working" || p.working !== false && !partDisabled(p))).length
    } },
    { name: "parts_raising", params: [str("Stat")], returns: "list", summary: 'ship_build: the names of the parts (not the hull) whose rules raise that ship stat (part.raises, arc-only bonuses included) \u2014 e.g. Ancient Grand Cruiser: no part may raise "armour".', scopes: {
      attacker: (c, [st]) => (c.ship?.parts ?? []).filter((p) => !p.isHull && (p.raises ?? []).includes(String(st))).map((p) => p.name)
    } },
    { name: "has_keyword", params: [str("Name")], returns: "bool", summary: "ship_build: the vessel carries the keyword (special rule) by name, spelling-blind.", scopes: {
      attacker: (c, [n]) => (c.ship?.keywords ?? []).some((k) => normName(k.name ?? k) === normName(n))
    } },
    { name: "keyword_count", params: [str("Group")], returns: "number", summary: `ship_build: how many of the vessel's keywords belong to that group (e.g. "Klan": Da Klanz allows exactly one).`, scopes: {
      attacker: (c, [g]) => (c.ship?.keywords ?? []).filter((k) => normName(k.group ?? "") === normName(g)).length
    } },
    { name: "toggle", params: [str("Label"), val("default")], returns: "bool", summary: "ship_build: a switch on the ship \u2014 its setting (ship.toggles[label]) or, when unset, the default. The switch is registered whatever its value, so the ship sheet lists it (GM 2026-12-22, Powered by Stars: on unless the GM switches it off). Any checkpoint.", scopes: {
      attacker: (c, [l, d2]) => readToggle(c, l, d2)
    } },
    { name: "undamaged", params: [str("Component type")], returns: "bool", summary: `ship_build: no component of that type (or name) on the ship is Damaged \u2014 undamaged("bridge"). In a branch that only modifies it is a stored play condition, read from the ship's state (state.damaged) when the entry is used; no switch.`, scopes: {
      attacker: (c, [n]) => !(c.ship?.damaged ?? []).some((d2) => String(d2).trim().toLowerCase() === String(n).trim().toLowerCase())
    } },
    { name: "slot", params: [{ ...str("Slots"), oneOf: SLOT_NAMES }], returns: "bool", summary: 'ship_build: the part sits in one of these slots \u2014 slot("prow") or slot("prow,dorsal"). Names are checked when the rule is compiled: prow, dorsal, port, starboard, keel, aft, essential, supplemental.', scopes: {
      attacker: (c, [names]) => String(names).split(",").map((x) => x.trim()).includes(String(c.part?.location ?? "").toLowerCase())
    } },
    { name: "hull_at_least", params: [{ ...str("Class"), oneOf: HULL_CLASSES }], returns: "bool", summary: "ship_build: the hull is this class or larger, in the order transport, raider, frigate, light_cruiser, cruiser, battlecruiser, grand_cruiser (from ship.category, else ship.hull_class). True when the class is unknown, so a check never flags a hull it cannot judge.", scopes: {
      attacker: (c, [cls]) => {
        const r = hullRank(c);
        return r < 0 || r >= HULL_CLASSES.indexOf(cls);
      }
    } },
    { name: "hull_at_most", params: [{ ...str("Class"), oneOf: HULL_CLASSES }], returns: "bool", summary: "ship_build: the hull is this class or smaller (same order as hull_at_least). True when the class is unknown.", scopes: {
      attacker: (c, [cls]) => {
        const r = hullRank(c);
        return r < 0 || r <= HULL_CLASSES.indexOf(cls);
      }
    } },
    { name: "class_granted", params: [str("Classes")], returns: "bool", summary: 'ship_build.VALIDATE: a hull keyword\'s `declare counts_as` lets this ship use parts of one of these hull classes ("cruiser" or "C,BC"), for the current part\'s type (a grant `for "Void Shields"` covers only that type). The hull-class checks add `and not class_granted(\u2026)`.', scopes: {
      attacker: (c, [cls]) => {
        const want = String(cls).split(",").map(classWord).filter(Boolean);
        const type = String(c.part?.type ?? c.part?.role ?? "").toLowerCase();
        return (factsOf(c)?.grants ?? []).some((g) => want.includes(classWord(g.cls)) && (!g.forType || String(g.forType).toLowerCase() === type));
      }
    } },
    { name: "parts_raise_total", params: [str("Stat")], returns: "number", summary: 'ship_build.DERIVED: the sum of the increases the parts other than the hull made to that stat in this line (nominal or current) \u2014 for clamps such as Oversized Monstrosity: `priority 100 then set speed += 0 - parts_raise_total("speed")`. 0 elsewhere.', scopes: {
      attacker: (c, [st]) => (c.shipCounted ?? []).filter((x) => x.stat === String(st) && !x.hull && "delta" in x && x.delta > 0).reduce((a, x) => a + x.delta, 0)
    } },
    { name: "parts_with_ref", params: [str("Record id"), opt(str("Mode"))], returns: "number", summary: `ship_build: how many parts (not the hull) are that record (by id: the part's ref); Mode "working" counts only parts that are not Disabled. Matches on ids, never names.`, scopes: {
      attacker: (c, [r, m]) => (c.ship?.parts ?? []).filter((p) => !p.isHull && p.ref === String(r) && (m !== "working" || p.working !== false && !partDisabled(p))).length
    } },
    { name: "parts_fitted_as", params: [str("Class"), str("Also has")], returns: "list", summary: 'ship_build: the names of the parts (not the hull) fitted as their variant for the first hull class whose record also has a variant for the second \u2014 Hybrid Vessel: `parts_fitted_as("transport", "cruiser")` lists parts that must take the cruiser variant instead.', scopes: {
      attacker: (c, [fit, also]) => {
        const has = (v, k) => (Array.isArray(v) ? v : String(v ?? "").split(",")).map(classWord).includes(classWord(k));
        return (c.ship?.parts ?? []).filter((p) => !p.isHull && has(p.variant, fit) && !has(p.variant, also) && (p.variants ?? []).some((v) => has(v, also))).map((p) => p.name);
      }
    } },
    { name: "has_variant", params: [str("Class")], returns: "bool", summary: `ship_build: the current part's record has a profile (variant) for that hull class ("cruiser", "transport"). Scope: component (bare call reads the current part).`, scopes: {
      attacker: (c, [cls]) => (c.part?.variants ?? []).some((v) => (Array.isArray(v) ? v : String(v).split(",")).map(classWord).includes(classWord(cls)))
    } },
    { name: "hull_name_has", params: [str("Text")], returns: "bool", summary: `ship_build: the ship's hull name contains the text (case-blind) \u2014 "Valid hulls: Kestrel-class only".`, scopes: {
      attacker: (c, [t]) => String(c.ship?.hull?.label ?? "").toLowerCase().includes(String(t).toLowerCase())
    } },
    // --- a ship in play: the ship actor (ctx.actor) and the change in hand ---
    { name: "pool", params: [one("Pool", LOSS_POOLS)], returns: "number", summary: 'A ship in play: the current value of a pool: "integrity", "population" or "morale"; 0 when the ship has no such pool.', scopes: {
      attacker: (c, [p]) => num(c.actor?.pools?.[p]?.cur)
    } },
    { name: "below", params: [one("Pool", LOSS_POOLS), val("n")], returns: "bool", summary: `A ship in play: the pool's current value is n or less, below("morale", 70). False when the ship has no such pool.`, scopes: {
      attacker: (c, [p, n]) => typeof c.actor?.pools?.[p]?.cur === "number" && c.actor.pools[p].cur <= n
    } },
    { name: "crossed_below", params: [one("Pool", LOSS_POOLS), val("n")], returns: "bool", summary: 'ship_change.AFTER: this change took the pool from above n to n or less: crossed_below("morale", 70) is true for 72 \u2192 69 and for 71 \u2192 70, false for 69 \u2192 66.', scopes: {
      attacker: (c, [p, n]) => moved(c, p, (before, after) => before > n && after <= n)
    } },
    { name: "crossed_above", params: [one("Pool", LOSS_POOLS), val("n")], returns: "bool", summary: "ship_change.AFTER: this change took the pool from n or less to above n, the reverse of crossed_below.", scopes: {
      attacker: (c, [p, n]) => moved(c, p, (before, after) => before <= n && after > n)
    } },
    { name: "counter", params: [str("Name")], returns: "number", summary: 'A ship in play: the value of one of its counters (`set counter "name" += 1`); 0 when it was never set.', scopes: {
      attacker: (c, [n]) => num(c.actor?.counters?.[n])
    } },
    { name: "is", params: [one("Kind", ["lose", "restore", "component", "status", ...LOSS_POOLS])], returns: "bool", summary: 'ship_change: the change is of this kind ("lose", "restore", "component", "status") or changes this pool ("integrity", "population", "morale"): change.is("lose") and change.is("morale"). "status" is a status gained; one cleared has change.kind "clear_status". Scope: change.', scopes: {
      change: (c, [k]) => c.change?.kind === k || c.change?.pool === k
    } }
  ];
  var FUNCTION_DEFS = FUNCTION_DEFS_RAW.map((d2) => ({
    ...d2,
    signature: `${d2.name}(${renderParams(d2.params)})`
  }));
  var FUNCTION_ARITY = Object.fromEntries(FUNCTION_DEFS.map((d2) => [d2.name, {
    min: d2.params.filter((p) => !p.optional).length,
    max: d2.params.length
  }]));
  var FUNCTION_ALIASES = {};
  var SLOT_DEFS = {
    pen: {
      modes: ["=", "+="],
      at: "PENETRATION",
      summary: 'Armour penetration. `+=` accumulates under the rule\'s named modifier slot ("+= pen" doubles it); `=` overwrites the base.',
      apply: (ctx, op, v, meta) => {
        if (op === "+=") {
          const key = meta?.penKey ?? "penetration";
          ctx.penModifiers[key] = (ctx.penModifiers[key] || 0) + v;
        } else ctx.pen = v;
      }
    },
    rf_threshold: {
      modes: ["="],
      at: "DIE_ADJUST",
      summary: "The natural die value that triggers Righteous Fury (default 10; e.g. Vengeful lowers it).",
      apply: (ctx, op, v) => {
        ctx.rfThreshold = v;
      }
    },
    jam_threshold: {
      modes: ["="],
      at: "POST_ROLL",
      summary: "A ranged weapon jams on a roll greater than this (default 96). Reliable/Unreliable & craftsmanship set it.",
      apply: (ctx, op, v) => {
        ctx.jamThreshold = v;
      }
    },
    scatter: {
      modes: ["=", "+="],
      at: "ON_MISS",
      summary: "Scatter distance: `=` sets the base and activates scatter; `+=` adds a rule-named distance modifier. Final distance = max(0, base + modifiers).",
      apply: (ctx, op, v, meta) => {
        if (op === "+=") {
          const key = meta?.penKey ?? "scatter";
          ctx.scatterModifiers[key] = (ctx.scatterModifiers[key] || 0) + v;
        } else ctx.scatter = { active: true, base: v };
      }
    },
    damage_type: {
      modes: ["="],
      at: "DAMAGE_POOL, DIE_ADJUST",
      summary: `Override this hit's damage type (e.g. Sanctified \u2192 "Holy"); surfaced on the damage result.`,
      apply: (ctx, op, v) => {
        ctx.damageType = v;
      }
    },
    extra_dice: {
      modes: ["+="],
      at: "DAMAGE_POOL",
      summary: "Extra dice added to the damage pool (same size as the weapon die). `add_die N` is sugar for `set extra_dice += N`.",
      apply: (ctx, op, v) => {
        ctx.extraDice = (ctx.extraDice || 0) + v;
      }
    },
    extra_hits: {
      modes: ["+="],
      at: "HIT_COUNT_BONUS",
      summary: "Additional hits. `add_hits N` is sugar for `set extra_hits += N`.",
      apply: (ctx, op, v) => {
        ctx.additionalHits = (ctx.additionalHits || 0) + v;
      }
    },
    effective_psy_rating: {
      modes: ["+="],
      at: "power.MODIFIERS",
      summary: "power.*: bonus points on the manifested psy rating (Warp Conduit's Fate-bought 1d5). Potency only \u2014 the push penalty stays on the CHOSEN rating.",
      apply: (ctx, op, v) => {
        ctx.finalPsyRating = (ctx.finalPsyRating || 0) + v;
      }
    },
    phenomena_roll: {
      modes: ["+="],
      at: "power.POST_ROLL, power.PHENOMENA",
      summary: "power.*: modifier to the Table 6\u20132 Psychic Phenomena roll (unbound +10, Warp Conduit +30, sustaining, Warp-tainted).",
      apply: (ctx, op, v) => {
        ctx.phenomenaModifier = (ctx.phenomenaModifier || 0) + v;
      }
    },
    perils_roll: {
      modes: ["+="],
      at: "power.POST_ROLL, power.PHENOMENA, power.PERILS",
      summary: "power.*: modifier to the Table 6\u20133 Perils of the Warp roll (a Warp-tainted psyker's permanent +10).",
      apply: (ctx, op, v) => {
        ctx.perilsModifier = (ctx.perilsModifier || 0) + v;
      }
    },
    rider_dice: {
      modes: ["+="],
      at: "power.EFFECT",
      summary: "power.EFFECT: d10s of direct rider damage the engine rolls after the power resolves (the Force weapon's +1d10 per DoS, p.145); type from `set damage_type` (default Energy), ignoring Armour and Toughness.",
      apply: (ctx, op, v) => {
        ctx.riderDice = (ctx.riderDice || 0) + v;
      }
    },
    unnatural_toughness_reduction: {
      modes: ["+="],
      at: "PENETRATION",
      summary: "Reduce the target's Unnatural Toughness for this damage calc (Felling; Sanctified vs Daemonic). `reduce_unnatural_toughness N` is sugar.",
      apply: (ctx, op, v) => {
        ctx.unnaturalToughnessReduction = (ctx.unnaturalToughnessReduction || 0) + v;
      }
    }
  };
  var SHIP_STATS2 = ["speed", "manoeuvrability", "detection", "armour", "shields", "turrets", "integrity", "morale", "population"];
  for (const stat of SHIP_STATS2) {
    SLOT_DEFS[stat] = {
      modes: ["=", "+="],
      at: "ship_build.*",
      summary: `Ship ${stat}. At BASE/COMPONENTS: \`+=\` adds a contribution from the current part, \`=\` provides a value (the highest provided wins). At DERIVED: acts on the folded value (+= skipped while it is unknown).`,
      apply: (ctx, op, v, meta) => {
        if (!ctx.shipStats) throw new Error(`Slot '${stat}' is only meaningful in the ship_build pipeline`);
        if (ctx.shipFolded) {
          if (op === "=") ctx.shipStats[stat] = v;
          else if (ctx.shipStats[stat] !== null && ctx.shipStats[stat] !== void 0) ctx.shipStats[stat] += v;
          return;
        }
        ctx.shipContributions.push({
          stat,
          [op === "=" ? "set" : "delta"]: v,
          source: ctx.part?.name ?? meta?.ruleName ?? null,
          rule: meta?.ruleName ?? null,
          uid: ctx.part?.uid ?? null,
          hull: !!ctx.part?.isHull,
          active: ctx.part ? ctx.part.working !== false : true,
          conditional: !!ctx.pendingCircumstance,
          ...ctx.pendingCircumstance ? { text: ctx.pendingCircumstance } : {}
        });
      }
    };
  }
  var FLAG_DEFS = {
    no_parry: {
      at: "POST_ROLL",
      summary: "The attack cannot be Parried (Flexible); the engagement refuses a Parry reaction and notes it. `prevent_parry` is sugar.",
      apply: (ctx) => {
        ctx.preventParry = true;
      }
    },
    cannot_parry: {
      at: "PARRY",
      summary: "THIS weapon cannot be used to Parry (Unwieldy); resolveParry refuses the reaction. `cannot_parry` (verb) is sugar.",
      apply: (ctx) => {
        ctx.cannotParry = true;
      }
    },
    detonate: {
      at: "ON_MISS",
      summary: "Resolve the weapon's damage at the scatter point even on a miss (Blast). `detonate` (verb) is sugar.",
      apply: (ctx) => {
        ctx.detonate = true;
      }
    },
    attack_failed: {
      at: "POST_ROLL",
      summary: "Cancel the attack's success (a jam). `fail` is sugar.",
      apply: (ctx) => {
        ctx.success = false;
      }
    },
    phenomena: {
      at: "power.POST_ROLL",
      summary: "power.*: force a Psychic Phenomena roll regardless of doubles/push (Blood Rain's automatic Perils, house rules).",
      apply: (ctx) => {
        ctx.phenomenaTriggered = true;
        ctx.phenomenaReason = "forced by rule";
      }
    },
    no_phenomena: {
      at: "power.POST_ROLL",
      summary: "power.*: cancel the Psychic Phenomena roll (Warp Lock).",
      apply: (ctx) => {
        ctx.phenomenaTriggered = false;
        ctx.phenomenaCancelledBy = ctx.rollLabel ?? "rule";
      }
    },
    reroll_phenomena: {
      at: "power.PHENOMENA",
      summary: "power.PHENOMENA: roll Table 6\u20132 a second time and keep the LOWER result \u2014 both are reported (Favoured by the Warp).",
      apply: (ctx) => {
        ctx.rerollPhenomena = true;
      }
    },
    keep_highest: {
      at: "DAMAGE_POOL",
      summary: "Keep only the original number of damage dice, highest values (pairs with extra dice \u2014 Tearing). `keep_highest` (verb) is sugar.",
      apply: (ctx) => {
        ctx.keepHighest = ctx.parsed.count;
        ctx.tearing = true;
      }
    }
  };
  var EFFECT_ACTIONS = ["lose", "restore", "component", "set_counter", "apply_status", "clear_status", "roll_on", "require_test"];
  var SHIP_ONLY_ACTIONS = /* @__PURE__ */ new Set(["lose", "restore", "component", "set_counter"]);
  var INTERCEPTS = { cancel_change: "cancel change", reduce_change: "reduce change", set_change: "set change", replace_change: "replace change" };
  var SHIP_ACTIONS2 = /* @__PURE__ */ new Set([...EFFECT_ACTIONS, ...Object.keys(INTERCEPTS), "emit", "declare_finding", "suppress"]);
  function verbOf(a) {
    if (a.action === "set_slot") return `set ${a.slot}`;
    if (a.action === "set_flag") return `flag ${a.flag}`;
    return /^(add|set|cancel)_modifier$|^set_counter$|^declare_/.test(a.action) ? a.action.replace("_", " ") : INTERCEPTS[a.action] ?? a.action;
  }
  function shipInstead(a) {
    if (a.action === "declare_damage") {
      const { type, value, count, sides } = a.value ?? {};
      return `lose integrity ${type === "Number" ? value : type === "Dice" ? `${count}d${sides}` : "n"}`;
    }
    if (a.action === "set_slot") return SHIP_STATS2.includes(a.slot) ? `modify stat("${a.slot}") +n (at ship_build.MODIFIERS)` : null;
    if (/^(add|set|cancel|declare)_modifier$/.test(a.action)) return "modify <what> +n (at ship_build.MODIFIERS) or reduce change by n (at ship_change.BEFORE)";
    return null;
  }
  var SLOT_DOCS = Object.entries(SLOT_DEFS).map(([name, s]) => ({
    name,
    modes: s.modes,
    at: s.at,
    summary: s.summary
  }));
  var FLAG_DOCS = Object.entries(FLAG_DEFS).map(([name, f]) => ({
    name,
    at: f.at,
    summary: f.summary
  }));
  var buildFlat = (defs, aliases) => {
    const flat = {};
    for (const d2 of defs) if (d2.scopes.attacker) flat[d2.name] = d2.scopes.attacker;
    for (const [alias, [scope, base]] of Object.entries(aliases)) {
      const def = defs.find((x) => x.name === base);
      if (def?.scopes[scope]) flat[alias] = def.scopes[scope];
    }
    return flat;
  };
  var buildScoped = (defs) => {
    const out = {};
    for (const s of SCOPE_NAMES) out[s] = {};
    for (const d2 of defs) for (const [s, get] of Object.entries(d2.scopes)) out[s][d2.name] = get;
    return out;
  };
  var FLAT_FACTS = buildFlat(FACT_DEFS, FACT_ALIASES);
  var FLAT_FUNCTIONS = buildFlat(FUNCTION_DEFS, FUNCTION_ALIASES);
  var SCOPED_FACTS = buildScoped(FACT_DEFS);
  var SCOPED_FUNCTIONS = buildScoped(FUNCTION_DEFS);
  var FACT_DOCS = [
    ...FACT_DEFS.filter((d2) => d2.scopes.attacker).map((d2) => ({
      name: d2.name,
      type: d2.type,
      summary: d2.summary,
      scopes: Object.keys(d2.scopes)
    })),
    ...Object.entries(FACT_ALIASES).map(([alias, [scope, base]]) => ({
      name: alias,
      type: FACT_DEFS.find((d2) => d2.name === base)?.type ?? "unknown",
      summary: `Alias of ${scope}.${base} (legacy prefixed name).`,
      scopes: [scope]
    }))
  ];
  var FUNCTION_DOCS = [
    ...FUNCTION_DEFS.filter((d2) => d2.scopes.attacker).map((d2) => ({
      name: d2.name,
      signature: d2.signature,
      returns: d2.returns,
      summary: d2.summary,
      scopes: Object.keys(d2.scopes)
    })),
    ...Object.entries(FUNCTION_ALIASES).map(([alias, [scope, base]]) => {
      const def = FUNCTION_DEFS.find((d2) => d2.name === base);
      return {
        name: alias,
        signature: def ? def.signature.replace(def.name, alias) : `${alias}(\u2026)`,
        returns: def?.returns ?? "unknown",
        summary: `Alias of ${scope}.${base}(\u2026) (legacy prefixed name).`,
        scopes: [scope]
      };
    })
  ];
  var SCOPED_ONLY_DOCS = FACT_DEFS.filter((d2) => !d2.scopes.attacker).map((d2) => ({
    name: d2.name,
    type: d2.type,
    summary: d2.summary,
    scopes: Object.keys(d2.scopes)
  }));
  var SCOPED_ONLY_FUNCTION_DOCS = FUNCTION_DEFS.filter((d2) => !d2.scopes.attacker).map((d2) => ({
    name: d2.signature,
    type: d2.returns,
    summary: d2.summary,
    scopes: Object.keys(d2.scopes)
  }));

  // api/lib/dsl/parser.mjs
  var RULE_KINDS = /* @__PURE__ */ new Set([
    "quality",
    "talent",
    "trait",
    "circumstance",
    "condition",
    "configuration",
    "mechanic",
    "miscellaneous",
    "component",
    "hull",
    "ship"
    // ship_build labels (RT voidships)
  ]);
  var ACTION_INPUTS = ["component", "target", "weapon", "number"];
  var ACTION_BODY_KEYWORDS = /* @__PURE__ */ new Set(["type", "attack", "subtype", "granted", "meta", "input", "test", "success", "per", "failure"]);
  var CURRENT_DSL_VERSION = 3;
  var RULE_PHASES = Object.freeze(["BUILD", "DERIVE", "PLAY"]);
  var KEYWORD_CHECKPOINTS = [
    CHECKPOINTS.SHIP_CHANGE_BEFORE,
    CHECKPOINTS.SHIP_CHANGE_AFTER,
    CHECKPOINTS.UPKEEP_TURN_START,
    CHECKPOINTS.UPKEEP_TURN_END,
    CHECKPOINTS.UPKEEP_ROUND_START,
    CHECKPOINTS.UPKEEP_ROUND_END
  ];
  var SHIP_STAT_SLOTS = /* @__PURE__ */ new Set(["speed", "manoeuvrability", "detection", "armour", "shields", "turrets", "integrity", "morale", "population"]);
  var COMPONENT_FLAGS = ["on_fire", "depressurised", "disabled"];
  var BARE_SELECTORS = ["chosen", "this", "struck"];
  var NAMED_SELECTORS = { named: "name", of_type: "type" };
  var COMPARE_OPS = /* @__PURE__ */ new Set(["==", "!=", ">=", "<=", ">", "<"]);
  var written = (t) => t.type === "string" ? `"${t.value.replace(/[\\"]/g, "\\$&")}"` : t.type === "dice" ? `${t.count}d${t.sides}` : String(t.value);
  var Parser = class {
    constructor(tokens) {
      this.toks = tokens;
      this.pos = 0;
    }
    peek(offset = 0) {
      return this.toks[this.pos + offset];
    }
    next() {
      return this.toks[this.pos++];
    }
    atEof() {
      return this.peek().type === "eof";
    }
    err(message, tok = this.peek()) {
      return new DslError(message, tok.line, tok.col);
    }
    isKw(value, offset = 0) {
      const t = this.peek(offset);
      return t.type === "ident" && t.value === value;
    }
    isPunct(value, offset = 0) {
      const t = this.peek(offset);
      return t.type === "punct" && t.value === value;
    }
    isOp(value, offset = 0) {
      const t = this.peek(offset);
      return t.type === "op" && t.value === value;
    }
    expectPunct(value) {
      if (!this.isPunct(value)) throw this.err(`Expected '${value}'`);
      return this.next();
    }
    expectKw(value) {
      if (!this.isKw(value)) throw this.err(`Expected '${value}'`);
      return this.next();
    }
    expectString(what = "a quoted string") {
      const t = this.peek();
      if (t.type !== "string") throw this.err(`Expected ${what}`);
      return this.next().value;
    }
    // --- program / rule ------------------------------------------------------
    parseProgram() {
      const rules = [], tables = [], actions = [], packages = [], specLists2 = [], registers = [], keywords = [];
      let dslVersion = null;
      while (!this.atEof()) {
        if (this.isKw("dsl") && this.peek(1)?.type === "number") {
          const tok = this.peek();
          this.next();
          const v = this.next().value;
          if (v < CURRENT_DSL_VERSION) {
            throw new DslError(`dsl ${v} is no longer supported (current: dsl ${CURRENT_DSL_VERSION}) \u2014 run \`node tools/migrate-dsl.mjs <file> --write\` to upgrade`, tok.line, tok.col);
          }
          if (dslVersion === null) dslVersion = v;
        } else if (this.isKw("roll_table")) tables.push(this.parseTable());
        else if (this.isKw("spec_list")) specLists2.push(this.parseSpecList());
        else if (this.isKw("action")) actions.push(this.parseActionDecl());
        else if (this.isKw("package")) packages.push(this.parsePackage());
        else if (this.isKw("register") && this.peek(1)?.type === "ident") registers.push(this.parseRegister());
        else if (this.isKw("keyword") && this.peek(1)?.type === "string") {
          const k = this.parseKeyword();
          keywords.push(k);
          rules.push(...k.rules);
        } else rules.push(this.parseRule());
      }
      return { type: "Program", rules, tables, actions, specLists: specLists2, registers, keywords, dslVersion: dslVersion ?? CURRENT_DSL_VERSION, package: packages[0] ?? null, packages };
    }
    // package "dh2.core.weapon-qualities" { system "dh2"  source "Book"  [requires "pkg"]* }
    // File-level provenance: the rule system this content belongs to, the source
    // book, and (future — layered registries) package dependencies.
    parsePackage() {
      const kw = this.expectKw("package");
      const name = this.expectString("a quoted package name");
      this.expectPunct("{");
      let system = null, source = null;
      const requires = [];
      while (!this.isPunct("}")) {
        if (this.atEof()) throw this.err("Unterminated package (expected '}')");
        if (this.isKw("system")) {
          this.next();
          system = this.expectString('a system id (e.g. "dh2")');
        } else if (this.isKw("source")) {
          this.next();
          source = this.expectString("a source book name");
        } else if (this.isKw("requires")) {
          this.next();
          requires.push(this.expectString("a package name"));
        } else throw this.err("Unexpected clause in package body (expected 'system', 'source' or 'requires')");
      }
      this.expectPunct("}");
      return { type: "Package", name, system, source, requires, line: kw.line, col: kw.col };
    }
    // register <kind> { "id" [as "Label"] [default on|off] [reset round|never], … } — the names typed modifiers may use (skills, ship
    // actions, objective types, circumstances, toggles, tables, …). Checked when a `modify` is compiled, so a
    // misspelt name is an error. Same-kind declarations merge across files (the first label wins).
    parseRegister() {
      const kw = this.expectKw("register");
      const k = this.next();
      if (!Object.hasOwn(REGISTER_KINDS, k.value)) throw this.err(`Unknown register '${k.value}' (one of: ${Object.keys(REGISTER_KINDS).join(", ")})`, k);
      this.expectPunct("{");
      const entries = [];
      while (!this.isPunct("}")) {
        if (this.atEof()) throw this.err("Unterminated register (expected '}')");
        const e = { id: this.expectString("a quoted name") };
        if (this.isKw("as")) {
          this.next();
          e.label = this.expectString("a label");
        }
        if (this.isKw("default")) {
          this.next();
          if (!this.isKw("on") && !this.isKw("off")) throw this.err("Expected 'on' or 'off' after default");
          e.default = this.next().value === "on";
        }
        if (k.value === "counter") e.reset = COUNTER_RESETS[0];
        if (this.isKw("reset")) {
          if (k.value !== "counter") throw this.err("'reset' applies to counters only");
          this.next();
          if (this.peek().type !== "ident" || !COUNTER_RESETS.includes(this.peek().value)) throw this.err("Expected 'round' or 'never' after reset");
          e.reset = this.next().value;
        }
        entries.push(e);
        if (this.isPunct(",") || this.isPunct(";")) this.next();
      }
      this.expectPunct("}");
      return { type: "Register", kind: k.value, entries, line: kw.line, col: kw.col };
    }
    // keyword "Name" [(p [= default], …)] [for hull | component | ship] { [meta {…}] <statements> [example …]* }
    //
    // ONE definition of a keyword, bound to every part that carries it (meta ref; default "kw:<name-slug>"). It
    // expands to ordinary rules, one per checkpoint, so nothing downstream is new:
    //   modify … / note …                       -> "<Name> (keyword modifiers)" at ship_build.MODIFIERS
    //   modify stat("x") ±n | = n  (no play condition, receiver, arc or die) ALSO
    //                                           -> "<Name> (keyword stats)" at ship_build.COMPONENTS (set x += n | = n)
    //   builtin | counts_as | component_modifier | action | action_modifier …   (as after `declare`)
    //                                           -> "<Name> (keyword built-ins | component modifiers | actions)" at ship_build.HULL
    //   require <predicate> else "message" [kind "…"] [field <expr>]   |   finding "kind" <message> …  (as after `declare`)
    //                                           -> "<Name> (keyword check)" at ship_build.VALIDATE (a finding when it fails)
    //   on <pipeline.CHECKPOINT> [priority n] [when <predicate>] then <action list>   (KEYWORD_CHECKPOINTS)
    //                                           -> "<Name> (keyword event <n>)" at that checkpoint, one rule each
    // `when <predicate> then a; b` gates the statements joined by ';'. A parameter is a number the carrier supplies
    // (part.params[ref] = [2] or { n: 2 }); inside the block its name is a value.
    parseKeyword() {
      const kw = this.expectKw("keyword");
      const name = this.expectString("a quoted keyword name");
      const params = [];
      if (this.isPunct("(")) {
        this.next();
        while (!this.isPunct(")")) {
          const t = this.peek();
          if (t.type !== "ident") throw this.err("Expected a parameter name");
          this.next();
          const prm = { name: t.value, default: null };
          if (this.isOp("=")) {
            this.next();
            const neg = this.isOp("-") ? (this.next(), -1) : 1;
            const n = this.peek();
            if (n.type !== "number") throw this.err("Expected a number as the default");
            prm.default = neg * this.next().value;
          }
          if (params.some((x) => x.name === prm.name)) throw this.err(`Duplicate parameter '${prm.name}'`, t);
          params.push(prm);
          if (this.isPunct(",")) this.next();
        }
        this.next();
      }
      let kind = "component";
      if (this.isKw("for")) {
        this.next();
        const t = this.peek();
        if (t.type !== "ident" || !["hull", "component", "ship"].includes(t.value)) throw this.err("Expected 'hull', 'component' or 'ship' after for");
        kind = this.next().value;
      }
      this.expectPunct("{");
      const outer = this.params;
      this.params = new Map(params.map((x) => [x.name, x]));
      const holder = { meta: null, branches: [] };
      const groups = { stats: [], modifiers: [], builtins: [], componentModifiers: [], actions: [], check: [] };
      const examples = [], events = [];
      const HULL_GROUP = { builtin: "builtins", counts_as: "builtins", component_modifier: "componentModifiers", action: "actions", action_modifier: "actions" };
      const and = (l, r) => l && r ? { type: "Logical", op: "and", left: l, right: r } : l ?? r;
      const add = (group, when, action) => {
        const last = groups[group][groups[group].length - 1];
        if (last && last.when === when) last.actions.push(action);
        else groups[group].push({ when, actions: [action] });
      };
      const statement = (when) => {
        const t = this.peek();
        if (this.isKw("modify")) {
          this.next();
          const a = this.parseModify();
          add("modifiers", when, a);
          const plain = a.target.kind === "stat" && !a.receiver && !a.arc && !a.dice && !a.per && SHIP_STAT_SLOTS.has(a.target.args[0]);
          if (plain && !(when && usesPlayConditions(when))) add("stats", when, { type: "Action", action: "set_slot", slot: a.target.args[0], op: a.set ? "=" : "+=", value: a.set ?? a.value });
        } else if (this.isKw("note")) add("modifiers", when, this.parseAction());
        else if (t.type === "ident" && Object.hasOwn(HULL_GROUP, t.value)) add(HULL_GROUP[t.value], when, this.parseDeclared());
        else if (this.isKw("finding")) add("check", when, this.parseDeclared());
        else if (this.isKw("require")) {
          this.next();
          const pred = this.parsePredicate();
          this.expectKw("else");
          const message = this.expectString("what to report when it fails");
          let fkind = "requirement", field = null;
          for (; ; ) {
            if (this.isKw("kind")) {
              this.next();
              fkind = this.expectString("a finding kind");
            } else if (this.isKw("field")) {
              this.next();
              field = this.parseExpr();
            } else break;
          }
          groups.check.push({
            when: and(when, { type: "Unary", op: "not", operand: pred }),
            actions: [{ type: "Action", action: "declare_finding", kind: fkind, message: { type: "String", value: `${name}: ${message}` }, value: null, expected: null, field, source: name }]
          });
        } else if (this.isKw("on")) throw this.err("An 'on' rule in a keyword body has a condition of its own (on <checkpoint> when \u2026 then \u2026)");
        else throw this.err(`Unexpected '${t.value ?? t.type}' in keyword body (expected modify | note | builtin | counts_as | component_modifier | action | action_modifier | require | finding | on | when | meta | example)`);
      };
      const atEnd = () => this.atClauseKeyword() || this.isKw("meta") || this.isKw("example");
      const eventRule = () => {
        const { line, col } = this.next(), at = this.peek();
        const on = this.parseCheckpointName();
        if (!KEYWORD_CHECKPOINTS.includes(on)) throw this.err(`A keyword's event rule cannot run at '${on}' (one of: ${KEYWORD_CHECKPOINTS.join(", ")})`, at);
        const priority = this.isKw("priority") ? this.parsePriority() : null;
        let when = null;
        if (this.isKw("when")) {
          this.next();
          when = this.parsePredicate();
        }
        this.expectKw("then");
        events.push({ on, priority, branches: [{ when, actions: this.parseActionList(atEnd) }], line, col });
      };
      while (!this.isPunct("}")) {
        if (this.atEof()) throw this.err("Unterminated keyword (expected '}')");
        if (this.isKw("meta")) {
          if (holder.meta) throw this.err(`Keyword "${name}" has a second 'meta' block: write everything in one`);
          this.parseClause(holder);
        } else if (this.isKw("example")) examples.push(this.parseExample(params));
        else if (this.isKw("on")) eventRule();
        else {
          let when = null;
          if (this.isKw("when")) {
            this.next();
            when = this.parsePredicate();
            this.expectKw("then");
          }
          statement(when);
          while (this.isPunct(";")) {
            this.next();
            if (this.isPunct("}") || this.isKw("on")) break;
            statement(when);
          }
        }
      }
      this.next();
      this.params = outer;
      const ref = holder.meta?.ref ?? `kw:${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")}`;
      const mk = (suffix, on, phases, branches) => ({
        type: "Rule",
        kind,
        name: `${name} (keyword ${suffix})`,
        tier: null,
        on,
        priority: null,
        meta: { page: holder.meta?.page ?? null, ref, source: holder.meta?.source ?? null, phases },
        replaces: null,
        branches,
        params,
        keyword: name,
        line: kw.line,
        col: kw.col
      });
      const rules = [];
      if (groups.builtins.length) rules.push(mk("built-ins", "ship_build.HULL", ["BUILD"], groups.builtins));
      if (groups.componentModifiers.length) rules.push(mk("component modifiers", "ship_build.HULL", ["DERIVE"], groups.componentModifiers));
      if (groups.actions.length) rules.push(mk("actions", "ship_build.HULL", ["PLAY"], groups.actions));
      if (groups.stats.length) rules.push(mk("stats", "ship_build.COMPONENTS", ["DERIVE"], groups.stats));
      if (groups.modifiers.length) rules.push(mk("modifiers", "ship_build.MODIFIERS", ["PLAY"], groups.modifiers));
      if (groups.check.length) rules.push(mk("check", "ship_build.VALIDATE", ["BUILD"], groups.check));
      events.forEach(({ on, priority, branches, line, col }, i) => {
        const rule = mk(`event ${i + 1}`, on, ["PLAY"], branches);
        rules.push({ ...rule, priority, line, col, meta: { ...rule.meta, ...holder.meta?.always ? { always: true } : {} } });
      });
      if (!rules.length) throw new DslError(`Keyword "${name}" does nothing (add a statement, or a note "\u2026")`, kw.line, kw.col);
      return { type: "Keyword", name, kind, params, ref, examples, rules, line: kw.line, col: kw.col };
    }
    // example "label" [(args)] { given <fact> <value> … expect … } — a small ship carrying the keyword and what must
    // come out (run by runKeywordExamples, lib/keyword-examples.mjs; never part of a ship build).
    //   given category "GC" | hull_class "cruiser" | faction "Ork" | location "dorsal" | craftsmanship "Good" | variable 2
    //         | house_rules | in "circumstance" | toggle "id" on|off | part "<record id>" [count n] [at "prow"]
    //         | pool "morale" 75 | status "Crippled" | crew_rating 40, then apply <effect> | tick, in order; dice "label" n   (in play: run through the kernel)
    //   expect stat("armour") ±n | modify <target> ±n | ±NdM [for …] | finding ["kind"] | no finding | builtin "<record id>" [count n]
    //         | event lose|restore [<pool>] n | pool "morale" 72 | status "Shaken" | no status "Shaken" | fired | not fired
    parseExample(params) {
      const kw = this.expectKw("example");
      const label = this.expectString("a quoted example name");
      const args = [];
      const number = () => {
        const neg = this.isOp("-") ? (this.next(), -1) : this.isOp("+") ? (this.next(), 1) : 1;
        const n = this.peek();
        if (n.type !== "number") throw this.err("Expected a number");
        return neg * this.next().value;
      };
      if (this.isPunct("(")) {
        this.next();
        while (!this.isPunct(")")) {
          args.push(number());
          if (this.isPunct(",")) this.next();
        }
        this.next();
      }
      if (args.length > params.length) throw this.err(`Example "${label}" gives ${args.length} values; the keyword takes ${params.length}`, kw);
      this.expectPunct("{");
      const given = { ship: {}, part: {}, parts: [], circumstances: [], toggles: {}, pools: [], statuses: [], crewRating: null, play: [], dice: [] }, expect = [];
      const nextClause = () => this.isKw("given") || this.isKw("expect");
      const STRINGS = { category: "ship", hull_class: "ship", faction: "ship", location: "part", craftsmanship: "part", type: "part" };
      while (!this.isPunct("}")) {
        if (this.atEof()) throw this.err("Unterminated example (expected '}')");
        if (this.isKw("given")) {
          this.next();
          const t = this.peek();
          if (t.type !== "ident") throw this.err("Expected what is given");
          this.next();
          if (["pool", "status", "crew_rating"].includes(t.value) && given.play.length) throw this.err(`'given ${t.value}' is how the ship starts: it goes before every 'given apply' and 'given tick'`, t);
          if (Object.hasOwn(STRINGS, t.value)) given[STRINGS[t.value]][t.value] = this.expectString("a quoted value");
          else if (t.value === "variable") given.part.variable = number();
          else if (t.value === "house_rules") given.ship.houseRules = true;
          else if (t.value === "in") given.circumstances.push(this.expectString("a circumstance"));
          else if (t.value === "toggle") {
            const id = this.expectString("a toggle id");
            if (!this.isKw("on") && !this.isKw("off")) throw this.err("Expected 'on' or 'off'");
            given.toggles[id] = this.next().value === "on";
          } else if (t.value === "part") {
            const o = { ref: this.expectString("a record id"), count: 1, at: null };
            for (; ; ) {
              if (this.isKw("count")) {
                this.next();
                o.count = number();
              } else if (this.isKw("at")) {
                this.next();
                o.at = this.expectString("a slot");
              } else break;
            }
            given.parts.push(o);
          } else if (t.value === "pool") {
            const pool = this.expectString("a quoted pool");
            given.pools.push([pool, number()]);
          } else if (t.value === "status") given.statuses.push(this.expectString("a quoted status"));
          else if (t.value === "crew_rating") given.crewRating = number();
          else if (t.value === "tick") given.play.push({ tick: true });
          else if (t.value === "dice") {
            const die = this.expectString("the label of a die");
            given.dice.push([die, number()]);
          } else if (t.value === "apply") {
            const from = this.pos, outer = this.params;
            this.params = null;
            const action = this.parseEffect(nextClause);
            this.params = outer;
            given.play.push({ text: this.toks.slice(from, this.pos).map(written).join(" "), action });
          } else throw this.err(`Unknown given '${t.value}' (category, hull_class, faction, location, craftsmanship, type, variable, house_rules, in, toggle, part, pool, status, crew_rating, apply, tick, dice)`, t);
        } else if (this.isKw("expect")) {
          this.next();
          if (this.isKw("no")) {
            this.next();
            if (this.isKw("finding")) {
              this.next();
              expect.push({ what: "no_finding" });
            } else if (this.isKw("status")) {
              this.next();
              expect.push({ what: "no_status", name: this.expectString("a quoted status") });
            } else throw this.err("Expected 'finding' or 'status' after 'expect no'");
          } else if (this.isKw("event")) {
            this.next();
            const kind = this.parseWord(["lose", "restore"], "event kind");
            const pool = this.peek().type === "ident" ? this.parsePool() : null;
            expect.push({ what: "event", kind, pool, amount: number() });
          } else if (this.isKw("pool")) {
            this.next();
            const pool = this.expectString("a quoted pool");
            expect.push({ what: "pool", pool, value: number() });
          } else if (this.isKw("status")) {
            this.next();
            expect.push({ what: "status", name: this.expectString("a quoted status") });
          } else if (this.isKw("fired")) {
            this.next();
            expect.push({ what: "fired" });
          } else if (this.isKw("not")) {
            this.next();
            this.expectKw("fired");
            expect.push({ what: "not_fired" });
          } else if (this.isKw("finding")) {
            this.next();
            expect.push({ what: "finding", kind: this.peek().type === "string" ? this.next().value : null });
          } else if (this.isKw("builtin")) {
            this.next();
            const e = { what: "builtin", ref: this.expectString("a record id"), count: null };
            if (this.isKw("count")) {
              this.next();
              e.count = number();
            }
            expect.push(e);
          } else if (this.isKw("modify")) {
            this.next();
            const target = this.parseTypedTarget();
            const e = { what: "modify", target, value: 0, dice: null, receiver: null };
            const sign = this.isOp("-") ? -1 : 1;
            if ((this.isOp("-") || this.isOp("+")) && this.peek(1)?.type === "dice") this.next();
            if (this.peek().type === "dice") {
              const d2 = this.next();
              let bonus = 0;
              if ((this.isOp("+") || this.isOp("-")) && this.peek(1)?.type === "number") {
                const sg = this.next().value === "-" ? -1 : 1;
                bonus = sg * this.next().value;
              }
              e.dice = { count: d2.count, sides: d2.sides, bonus, ...sign < 0 ? { negative: true } : {} };
            } else e.value = number();
            if (this.isKw("for")) {
              const a = this.parseModifyClauses({ receiver: null });
              e.receiver = a.receiver;
            }
            expect.push(e);
          } else if (this.isKw("stat")) {
            const target = this.parseTypedTarget();
            if (target.kind !== "stat") throw this.err('Expected stat("\u2026")');
            expect.push({ what: "stat", stat: target.args[0], value: number() });
          } else throw this.err("Expected stat(\u2026), modify \u2026, finding, no finding, builtin, event, pool, status, no status, fired or not fired after expect");
        } else throw this.err("Expected 'given' or 'expect' in an example");
        if (this.isPunct(";")) this.next();
      }
      this.next();
      if (!expect.length) throw new DslError(`Example "${label}" expects nothing`, kw.line, kw.col);
      return { label, args, given, expect, line: kw.line, col: kw.col };
    }
    // A typed target: stat("armour") | test("Skill"[, "Spec"]) | action("id") | attack("bs"[, "Weapon type"]) |
    // achievement("Type") | loss("morale"[, "cause"]) | table("id") | incoming(<target>). Names are checked by the compiler.
    parseTypedTarget(inner = false) {
      const t = this.peek();
      const kinds = [...Object.keys(TARGET_KINDS), "incoming"];
      if (t.type !== "ident" || !kinds.includes(t.value)) throw this.err(`Expected what is modified (${kinds.map((k) => `${k}(\u2026)`).join(", ")})`);
      this.next();
      this.expectPunct("(");
      if (t.value === "incoming") {
        if (inner) throw this.err("incoming() cannot be nested", t);
        const of = this.parseTypedTarget(true);
        this.expectPunct(")");
        return { kind: "incoming", of };
      }
      const args = [this.expectString("a quoted name")];
      while (this.isPunct(",")) {
        this.next();
        args.push(this.expectString("a quoted name"));
      }
      this.expectPunct(")");
      const def = TARGET_KINDS[t.value];
      if (args.length < def.min || args.length > def.max) throw this.err(`${t.value}() takes ${def.min === def.max ? def.min : `${def.min} or ${def.max}`} name${def.max === 1 ? "" : "s"}`, t);
      return { kind: t.value, args };
    }
    // modify <target> ([+|-]<expr | dice> | = <expr>) [for <receiver>] [per degree] [min <expr>] [arc "prow"] [group "…"] [label "…"] [text "…"]
    parseModify() {
      const a = {
        type: "Action",
        action: "modify",
        target: this.parseTypedTarget(),
        value: null,
        dice: null,
        receiver: null,
        set: null,
        per: null,
        min: null,
        arc: null,
        group: null,
        label: null,
        text: null,
        condition: null
      };
      if (this.isOp("=")) {
        this.next();
        a.set = this.parseExpr();
        a.value = { type: "Number", value: 0 };
        return this.parseModifyClauses(a);
      }
      if (this.isOp("+")) this.next();
      const neg = this.isOp("-") && this.peek(1)?.type === "dice";
      if (neg) this.next();
      if (this.peek().type === "dice") {
        const d2 = this.next();
        let bonus = 0;
        if ((this.isOp("+") || this.isOp("-")) && this.peek(1)?.type === "number") {
          const sign = this.next().value === "-" ? -1 : 1;
          bonus = sign * this.next().value;
        }
        a.dice = { count: d2.count, sides: d2.sides, bonus, ...neg ? { negative: true } : {} };
        a.value = { type: "Number", value: 0 };
      } else a.value = this.parseExpr();
      return this.parseModifyClauses(a);
    }
    parseModifyClauses(a) {
      for (; ; ) {
        if (this.isKw("for")) {
          this.next();
          const r = this.peek();
          if (r.type !== "ident" || !Object.hasOwn(RECEIVER_KINDS, r.value)) throw this.err(`Expected who receives it (${Object.keys(RECEIVER_KINDS).join(", ")})`);
          this.next();
          const def = RECEIVER_KINDS[r.value];
          a.receiver = { kind: r.value };
          if (def && !(def.optional && !this.isPunct("("))) {
            this.expectPunct("(");
            if (def.number) {
              const n = this.peek();
              if (n.type !== "number") throw this.err("Expected a range (a number)");
              a.receiver.range = this.next().value;
            } else a.receiver.name = this.expectString("a quoted name");
            this.expectPunct(")");
          }
        } else if (this.isKw("per")) {
          this.next();
          this.expectKw("degree");
          a.per = "degree";
        } else if (this.isKw("min")) {
          this.next();
          a.min = this.parseExpr();
        } else if (this.isKw("arc")) {
          this.next();
          a.arc = this.expectString("an arc");
        } else if (this.isKw("group")) {
          this.next();
          a.group = this.expectString("a modifier group");
        } else if (this.isKw("label")) {
          this.next();
          a.label = this.expectString("a label");
        } else if (this.isKw("text")) {
          this.next();
          a.text = this.expectString("the sentence");
        } else break;
      }
      return a;
    }
    // action "Name" { type <Type>  [attack] [subtype <name>]*  [granted] [meta { … }] [input <kind>, …]
    //                 [test "Skill" <expr> [with stat("…")] [opposed "Skill" [with stat("…")]]]
    //                 [success then …] [per degree then …] [failure then …] }
    //   `attack` is sugar for `subtype attack` — the key subtype many rules read. Which types exist depends on
    //   the rule system, so the compiler checks the type (`typeAt` is its position).
    parseActionDecl() {
      const kw = this.expectKw("action");
      const name = this.expectString("a quoted action name");
      this.expectPunct("{");
      const decl = {
        type: "ActionDecl",
        name,
        actionType: null,
        typeAt: null,
        subtypes: [],
        granted: false,
        meta: null,
        inputs: [],
        test: null,
        outcomes: { success: null, perDegree: null, failure: null },
        line: kw.line,
        col: kw.col
      };
      const addSub = (s) => {
        if (!decl.subtypes.includes(s)) decl.subtypes.push(s);
      };
      const outcome = (key, clause, at) => {
        if (decl.outcomes[key]) throw this.err(`Duplicate '${clause}' clause`, at);
        this.expectKw("then");
        decl.outcomes[key] = this.parseActionList(() => this.atActionBodyKeyword());
      };
      while (!this.isPunct("}")) {
        if (this.atEof()) throw this.err("Unterminated action (expected '}')");
        const at = this.peek();
        if (!this.atActionBodyKeyword()) {
          throw this.err("Unexpected clause in action body (expected 'type', 'attack', 'subtype', 'granted', 'meta', 'input', 'test', 'success', 'per degree' or 'failure')");
        }
        if (at.value === "meta") {
          decl.meta = this.parseMeta();
          continue;
        }
        this.next();
        switch (at.value) {
          case "type": {
            const t = this.peek();
            if (t.type !== "ident") throw this.err("Expected an action type after type");
            this.next();
            decl.actionType = t.value;
            decl.typeAt = { line: t.line, col: t.col };
            break;
          }
          case "attack":
            addSub("attack");
            break;
          case "subtype": {
            const t = this.peek();
            if (t.type !== "ident" && t.type !== "string") throw this.err("Expected a subtype name after subtype");
            this.next();
            addSub(t.value);
            break;
          }
          case "granted":
            decl.granted = true;
            break;
          case "input":
            decl.inputs.push(this.parseInputKind());
            while (this.isPunct(",")) {
              this.next();
              decl.inputs.push(this.parseInputKind());
            }
            break;
          case "test":
            if (decl.test) throw this.err("Duplicate 'test' clause", at);
            decl.test = this.parseActionTest();
            break;
          case "success":
            outcome("success", "success", at);
            break;
          case "per":
            this.expectKw("degree");
            outcome("perDegree", "per degree", at);
            break;
          case "failure":
            outcome("failure", "failure", at);
            break;
        }
      }
      this.expectPunct("}");
      if (!decl.actionType) throw new DslError(`Action "${name}" is missing a 'type' clause`, kw.line, kw.col);
      return decl;
    }
    atActionBodyKeyword() {
      const t = this.peek();
      return t.type === "ident" && ACTION_BODY_KEYWORDS.has(t.value);
    }
    parseInputKind() {
      const t = this.peek();
      if (t.type !== "ident") throw this.err(`Expected an input (${ACTION_INPUTS.join(", ")})`);
      if (!ACTION_INPUTS.includes(t.value)) throw this.err(`Unknown input '${t.value}' (one of: ${ACTION_INPUTS.join(", ")})`);
      return this.next().value;
    }
    // "Skill" <modifier-expr> [with stat("…")] [opposed "Skill" [with stat("…")]]
    parseActionTest() {
      const skill = this.expectString("the skill or characteristic to test");
      const modifier = this.parseExpr();
      const stat = this.parseWithStat();
      let opposed = null;
      if (this.isKw("opposed")) {
        this.next();
        const other = this.expectString("the opponent's skill or characteristic");
        opposed = { skill: other, stat: this.parseWithStat() };
      }
      return { skill, modifier, stat, opposed };
    }
    // [with stat("…")] — a ship stat used in place of a characteristic; null when absent
    parseWithStat() {
      if (!this.isKw("with")) return null;
      this.next();
      this.expectKw("stat");
      this.expectPunct("(");
      const stat = this.expectString("a stat name");
      this.expectPunct(")");
      return stat;
    }
    // spec_list "Name" [open] { "A", "B", … } — a SPECIALIZATION SET for a
    // specialist talent/skill (e.g. Weapon Training's weapon groups). `open`
    // marks lists the rulebook leaves extensible ("Other…", GM's discretion):
    // consumers offer the options AND a write-in. Same-named declarations
    // MERGE (union) across rule layers, so campaign DSL can add a new weapon
    // group without restating the core list.
    parseSpecList() {
      const kw = this.expectKw("spec_list");
      const name = this.expectString("a quoted specialization-set name");
      const open = this.isKw("open") ? (this.next(), true) : false;
      this.expectPunct("{");
      const options = [];
      while (!this.isPunct("}")) {
        if (this.atEof()) throw this.err("Unterminated spec_list (expected '}')");
        options.push(this.expectString("a quoted specialization option"));
        if (this.isPunct(",")) this.next();
      }
      this.expectPunct("}");
      if (!options.length && !open) throw this.err(`spec_list "${name}" is empty and not open \u2014 it can never be satisfied`);
      return { type: "SpecList", name, options, open, line: kw.line, col: kw.col };
    }
    // roll_table "Name" { die 1d10  <lo>[-<hi>]: "text" [=> "Status", …] [then <action>; …]  … }
    parseTable() {
      const kw = this.expectKw("roll_table");
      const name = this.expectString("a quoted table name");
      this.expectPunct("{");
      this.expectKw("die");
      const dieTok = this.peek();
      if (dieTok.type !== "dice") throw this.err("Expected a dice literal (e.g. 1d10) after die");
      this.next();
      const rows = [];
      while (!this.isPunct("}")) {
        if (this.atEof()) throw this.err("Unterminated roll_table (expected '}')");
        rows.push(this.parseTableRow());
      }
      this.expectPunct("}");
      return { type: "Table", name, die: { count: dieTok.count, sides: dieTok.sides }, rows, line: kw.line, col: kw.col };
    }
    parseTableRow() {
      const lo = this.peek();
      if (lo.type !== "number") throw this.err("Expected a roll value (e.g. 1 or 1-2) for a table row");
      this.next();
      let hi = lo.value;
      if (this.isOp("-")) {
        this.next();
        const h = this.peek();
        if (h.type !== "number") throw this.err("Expected the end of a roll range after -");
        this.next();
        hi = h.value;
      }
      this.expectPunct(":");
      const text = this.expectString("the row outcome text");
      const statuses = [];
      if (this.isOp("=>")) {
        this.next();
        statuses.push(this.expectString("a status name"));
        while (this.isPunct(",")) {
          this.next();
          statuses.push(this.expectString("a status name"));
        }
      }
      const row = { lo: lo.value, hi, text, statuses };
      if (this.isKw("then")) {
        this.next();
        row.actions = this.parseActionList();
      }
      if (this.isPunct(";")) this.next();
      return row;
    }
    parseRule() {
      const kindTok = this.peek();
      if (kindTok.type !== "ident" || !RULE_KINDS.has(kindTok.value)) {
        throw this.err("Expected a rule kind (quality | talent | trait | circumstance | condition | configuration | mechanic | miscellaneous | component | hull | ship)");
      }
      this.next();
      const name = this.expectString("a quoted rule name");
      const rule = {
        type: "Rule",
        kind: kindTok.value,
        name,
        tier: null,
        on: null,
        priority: null,
        meta: null,
        replaces: null,
        branches: [],
        line: kindTok.line,
        col: kindTok.col
      };
      if (this.isKw("tier")) {
        this.next();
        const n = this.peek();
        if (n.type !== "number") throw this.err("Expected an integer after tier");
        this.next();
        rule.tier = n.value;
      }
      this.expectPunct("{");
      while (!this.isPunct("}")) {
        if (this.atEof()) throw this.err("Unterminated rule body (expected '}')");
        this.parseClause(rule);
      }
      this.expectPunct("}");
      if (!rule.on) throw new DslError(`Rule "${name}" is missing an 'on <checkpoint>' clause`, rule.line, rule.col);
      if (!rule.branches.length) throw new DslError(`Rule "${name}" is missing a 'then ...' clause`, rule.line, rule.col);
      if (rule.branches.length === 1) {
        rule.when = rule.branches[0].when;
        rule.actions = rule.branches[0].actions;
      }
      return rule;
    }
    // The checkpoint after `on`. Namespaced pipelines (Phase 3): `on test.MODIFIERS`. A bare name belongs to the default
    // `attack` pipeline; an explicit `attack.` prefix is accepted and normalised away by the compiler.
    parseCheckpointName() {
      const cp = this.peek();
      if (cp.type !== "ident") throw this.err("Expected a checkpoint name after on");
      this.next();
      if (!(this.isPunct(".") && this.peek(1)?.type === "ident")) return cp.value;
      this.next();
      return `${cp.value}.${this.next().value}`;
    }
    // priority <INT>, with the parser at `priority`
    parsePriority() {
      this.next();
      const n = this.peek();
      if (n.type !== "number") throw this.err("Expected an integer after priority");
      this.next();
      return n.value;
    }
    // Rule-level clauses (`on`, `priority`) and `when …? then …` branches.
    parseClause(rule) {
      const t = this.peek();
      if (this.isKw("on")) {
        this.next();
        const name = this.parseCheckpointName();
        if (rule.on) throw this.err("Duplicate 'on' clause", t);
        rule.on = name;
      } else if (this.isKw("replaces")) {
        this.next();
        (rule.replaces ?? (rule.replaces = [])).push(this.expectString('a qualified rule id (e.g. "dh2.core.mechanics/jam")'));
      } else if (this.isKw("priority")) {
        rule.priority = this.parsePriority();
      } else if (this.isKw("meta")) {
        rule.meta = this.parseMeta();
      } else if (this.isKw("when")) {
        this.next();
        const when = this.parsePredicate();
        if (!this.isKw("then")) throw this.err("Expected 'then' after a 'when' condition");
        this.next();
        rule.branches.push({ when, actions: this.parseActionList() });
      } else if (this.isKw("then")) {
        this.next();
        rule.branches.push({ when: null, actions: this.parseActionList() });
      } else {
        throw this.err(`Unexpected '${t.value ?? t.type}' in rule body (expected on | priority | meta | replaces | when | then)`);
      }
    }
    // meta { … }, with the parser at `meta` (rules and action declarations share it)
    parseMeta() {
      this.next();
      this.expectPunct("{");
      const meta = { page: null, ref: null, source: null };
      while (!this.isPunct("}")) {
        if (this.atEof()) throw this.err("Unterminated meta (expected '}')");
        if (this.isKw("page")) {
          this.next();
          const n = this.peek();
          if (n.type !== "number") throw this.err("Expected a page number after page");
          this.next();
          meta.page = n.value;
        } else if (this.isKw("ref")) {
          this.next();
          meta.ref = this.expectString("a reference string");
        } else if (this.isKw("source")) {
          this.next();
          meta.source = this.expectString("a source book name");
        } else if (this.isKw("phase")) {
          this.next();
          const at = this.peek();
          const ph = this.expectString("a phase (BUILD, DERIVE or PLAY)");
          if (!RULE_PHASES.includes(ph)) throw this.err(`Unknown phase "${ph}" (expected BUILD, DERIVE or PLAY)`, at);
          meta.phases ?? (meta.phases = []);
          if (!meta.phases.includes(ph)) meta.phases.push(ph);
        } else if (this.isKw("always")) {
          this.next();
          meta.always = true;
        } else throw this.err("Unexpected clause in meta body (expected 'page', 'ref', 'source', 'phase' or 'always')");
      }
      this.expectPunct("}");
      return meta;
    }
    /** action { ";" action }. `atEnd` says whether the parser is at a word that opens the surrounding body's next clause.
     *  An action that holds a list of its own (`on_pass`) gets the same `atEnd`, so both lists end at that word. */
    parseActionList(atEnd = () => this.atClauseKeyword()) {
      const actions = [this.parseAction(atEnd)];
      while (this.isPunct(";")) {
        this.next();
        if (this.isPunct("}") || atEnd()) break;
        if (this.peek().type === "number") break;
        actions.push(this.parseAction(atEnd));
      }
      return actions;
    }
    atClauseKeyword() {
      return this.isKw("on") || this.isKw("priority") || this.isKw("when") || this.isKw("then");
    }
    // --- predicates (boolean) ------------------------------------------------
    parsePredicate() {
      return this.parseOr();
    }
    parseOr() {
      let left = this.parseAnd();
      while (this.isKw("or")) {
        this.next();
        left = { type: "Logical", op: "or", left, right: this.parseAnd() };
      }
      return left;
    }
    parseAnd() {
      let left = this.parseNot();
      while (this.isKw("and")) {
        this.next();
        left = { type: "Logical", op: "and", left, right: this.parseNot() };
      }
      return left;
    }
    parseNot() {
      if (this.isKw("not")) {
        this.next();
        return { type: "Unary", op: "not", operand: this.parseNot() };
      }
      return this.parseComparison();
    }
    parseComparison() {
      const left = this.parseAtomPred();
      const t = this.peek();
      if (t.type === "op" && COMPARE_OPS.has(t.value)) {
        this.next();
        return { type: "Comparison", op: t.value, left, right: this.parseValue() };
      }
      return left;
    }
    parseAtomPred() {
      if (this.isPunct("(")) {
        this.next();
        const inner = this.parsePredicate();
        this.expectPunct(")");
        return inner;
      }
      return this.parseValue();
    }
    // --- arithmetic expressions (action values) ------------------------------
    parseExpr() {
      return this.parseAdd();
    }
    parseAdd() {
      let left = this.parseMul();
      while (this.isOp("+") || this.isOp("-")) {
        const op = this.next().value;
        left = { type: "Binary", op, left, right: this.parseMul() };
      }
      return left;
    }
    parseMul() {
      let left = this.parseUnary();
      while (this.isOp("*") || this.isOp("/")) {
        const op = this.next().value;
        left = { type: "Binary", op, left, right: this.parseUnary() };
      }
      return left;
    }
    parseUnary() {
      if (this.isOp("-")) {
        this.next();
        return { type: "Unary", op: "neg", operand: this.parseUnary() };
      }
      return this.parseFactor();
    }
    parseFactor() {
      if (this.isPunct("(")) {
        this.next();
        const e = this.parseExpr();
        this.expectPunct(")");
        return e;
      }
      return this.parseValue();
    }
    // --- shared value/atom ---------------------------------------------------
    parseValue() {
      const t = this.peek();
      if (t.type === "number") {
        this.next();
        return { type: "Number", value: t.value };
      }
      if (t.type === "string") {
        this.next();
        return { type: "String", value: t.value };
      }
      if (t.type === "dice") {
        this.next();
        return { type: "Dice", count: t.count, sides: t.sides };
      }
      if (t.type === "ident") {
        if (t.value === "true" || t.value === "false") {
          this.next();
          return { type: "Boolean", value: t.value === "true" };
        }
        if (this.params?.has(t.value) && !this.isPunct("(", 1) && !this.isPunct(".", 1)) {
          this.next();
          return { type: "Param", name: t.value };
        }
        this.next();
        let scope = null, name = t.value;
        if (this.isPunct(".") && this.peek(1)?.type === "ident") {
          this.next();
          scope = name;
          name = this.next().value;
        }
        if (this.isPunct("(")) {
          this.next();
          const args = [];
          if (!this.isPunct(")")) {
            args.push(this.parseExpr());
            while (this.isPunct(",")) {
              this.next();
              args.push(this.parseExpr());
            }
          }
          this.expectPunct(")");
          return scope ? { type: "Call", scope, name, args } : { type: "Call", name, args };
        }
        return scope ? { type: "Identifier", scope, name } : { type: "Identifier", name };
      }
      throw this.err(`Expected a value, got '${t.value ?? t.type}'`);
    }
    // --- actions -------------------------------------------------------------
    parseAction(atEnd) {
      const t = this.peek();
      if (t.type !== "ident") throw this.err("Expected an action");
      const kw = t.value;
      switch (kw) {
        case "add": {
          this.next();
          this.expectKw("modifier");
          const name = this.expectString("a modifier name");
          if (!this.isOp("=")) throw this.err("Expected '=' after modifier name");
          this.next();
          return { type: "Action", action: "add_modifier", name, value: this.parseExpr() };
        }
        case "set": {
          this.next();
          if (this.isKw("modifier")) {
            this.next();
            const name = this.expectString("a modifier name");
            if (!this.isOp("=")) throw this.err("Expected '=' after modifier name");
            this.next();
            return { type: "Action", action: "set_modifier", name, value: this.parseExpr() };
          }
          if (this.isKw("change")) {
            this.next();
            if (!this.isOp("=")) throw this.err("Expected '=' after 'set change'");
            this.next();
            return { type: "Action", action: "set_change", value: this.parseExpr() };
          }
          if (this.isKw("counter")) {
            this.next();
            const name = this.expectString("a counter name");
            if (!this.isOp("=") && !this.isOp("+=")) throw this.err("Expected '=' or '+=' after the counter's name");
            return { type: "Action", action: "set_counter", name, op: this.next().value, value: this.parseExpr() };
          }
          const slotTok = this.peek();
          if (slotTok.type !== "ident") throw this.err("Expected 'modifier' or a slot name after 'set'");
          this.next();
          let op;
          if (this.isOp("+=")) op = "+=";
          else if (this.isOp("=")) op = "=";
          else throw this.err(`Expected '=' or '+=' after slot '${slotTok.value}'`);
          this.next();
          return { type: "Action", action: "set_slot", slot: slotTok.value, op, value: this.parseExpr() };
        }
        case "cancel": {
          this.next();
          if (this.isKw("change")) {
            this.next();
            return { type: "Action", action: "cancel_change" };
          }
          this.expectKw("modifier");
          return { type: "Action", action: "cancel_modifier", name: this.expectString("a modifier name") };
        }
        case "multiply_hits": {
          this.next();
          return { type: "Action", action: "multiply_hits", value: this.parseExpr() };
        }
        case "floor_die": {
          this.next();
          return { type: "Action", action: "floor_die", value: this.parseExpr() };
        }
        case "cap_die": {
          this.next();
          return { type: "Action", action: "cap_die", value: this.parseExpr() };
        }
        case "emit": {
          this.next();
          const name = this.expectString("an effect name");
          let text = null;
          if (this.isPunct(",")) {
            this.next();
            text = this.expectString("effect description text");
          }
          return { type: "Action", action: "emit", name, text };
        }
        case "suppress": {
          this.next();
          return { type: "Action", action: "suppress", name: this.expectString("the name of a rule to suppress") };
        }
        case "flag": {
          this.next();
          const t2 = this.peek();
          if (t2.type !== "ident") throw this.err("Expected a flag name after flag");
          this.next();
          return { type: "Action", action: "set_flag", flag: t2.value };
        }
        case "corrode": {
          this.next();
          return { type: "Action", action: "corrode", value: this.parseExpr() };
        }
        case "declare": {
          this.next();
          return this.parseDeclared(atEnd);
        }
        case "bump_quality": {
          this.next();
          const name = this.expectString("a quality name");
          this.expectKw("by");
          return { type: "Action", action: "bump_quality", name, value: this.parseExpr() };
        }
        case "add_quality": {
          this.next();
          return { type: "Action", action: "add_quality", name: this.expectString("a quality name") };
        }
        case "modify": {
          this.next();
          return this.parseModify();
        }
        case "note": {
          this.next();
          const a = { type: "Action", action: "note", text: this.expectString("the note"), group: null, label: null, condition: null };
          for (; ; ) {
            if (this.isKw("group")) {
              this.next();
              a.group = this.expectString("a modifier group");
            } else if (this.isKw("label")) {
              this.next();
              a.label = this.expectString("a label");
            } else break;
          }
          return a;
        }
        case "require_test": {
          this.next();
          return this.parseRequireTest(atEnd);
        }
        case "roll_on": {
          this.next();
          return this.parseRollOn();
        }
        case "apply_status": {
          this.next();
          return this.parseApplyStatus();
        }
        case "clear_status": {
          this.next();
          return { type: "Action", action: "clear_status", name: this.expectString("a status name") };
        }
        // --- a ship in play: effects (one record each) ---
        case "lose": {
          this.next();
          const a = { type: "Action", action: "lose", pool: this.parsePool(), value: this.parseExpr(), cause: null };
          if (this.isKw("cause")) {
            this.next();
            a.cause = this.expectString("a cause");
          }
          return a;
        }
        case "restore": {
          this.next();
          return { type: "Action", action: "restore", pool: this.parsePool(), value: this.parseExpr() };
        }
        case "component": {
          this.next();
          return this.parseComponentEffect();
        }
        // --- and intercepts: what a ship_change.BEFORE rule does to the change (the compiler checks where) ---
        case "reduce": {
          this.next();
          this.expectKw("change");
          this.expectKw("by");
          const a = { type: "Action", action: "reduce_change", value: this.parseExpr(), min: null };
          if (this.isKw("min")) {
            this.next();
            a.min = this.parseExpr();
          }
          return a;
        }
        case "replace": {
          this.next();
          this.expectKw("change");
          this.expectKw("with");
          const at = this.peek();
          const effect = this.parseAction(atEnd);
          if (!EFFECT_ACTIONS.includes(effect.action)) throw this.err("Expected an effect after 'with' (lose, restore, component, set counter, apply_status, clear_status, roll_on or require_test)", at);
          return { type: "Action", action: "replace_change", effect };
        }
        default:
          throw this.err(`Unknown action '${kw}'`);
      }
    }
    /** One effect statement outside a rule. Its `on_pass` list may hold effects and `emit` only: nothing else has a meaning there. */
    parseEffect(atEnd) {
      const at = this.peek();
      const action = this.parseAction(atEnd);
      if (!EFFECT_ACTIONS.includes(action.action)) throw this.err("Expected an effect (lose, restore, component, set counter, apply_status, clear_status, roll_on or require_test)", at);
      const check2 = (actions) => {
        for (const a of actions) {
          if (a.action !== "emit" && !EFFECT_ACTIONS.includes(a.action)) throw this.err(`An effect's on_pass list may hold only effects and 'emit', not '${a.action}'`, at);
          check2(a.onPass ?? []);
        }
      };
      check2(action.onPass ?? []);
      return action;
    }
    /** One word from a fixed list, or an error that shows the list. */
    parseWord(list, what) {
      const t = this.peek();
      if (t.type !== "ident") throw this.err(`Expected a ${what} (one of: ${list.join(", ")})`);
      if (!list.includes(t.value)) throw this.err(`Unknown ${what} '${t.value}' (one of: ${list.join(", ")})`);
      return this.next().value;
    }
    parsePool() {
      return this.parseWord(LOSS_POOLS, "pool");
    }
    // component <selector> ( becomes <state> | gains <flag> | loses <flag> )
    parseComponentEffect() {
      const selector = this.parseSelector();
      const a = { type: "Action", action: "component", selector };
      if (this.isKw("becomes")) {
        this.next();
        a.state = this.parseWord(COMPONENT_STATES, "component state");
      } else if (this.isKw("gains") || this.isKw("loses")) {
        a.on = this.next().value === "gains";
        a.flag = this.parseWord(COMPONENT_FLAGS, "component flag");
      } else throw this.err("Expected 'becomes', 'gains' or 'loses' after the component");
      return a;
    }
    // chosen | this | struck | random ["type"] | named("…") | of_type("…")
    parseSelector() {
      const t = this.peek();
      const word = t.type === "ident" ? t.value : null;
      if (BARE_SELECTORS.includes(word)) {
        this.next();
        return { by: word };
      }
      if (word === "random") {
        this.next();
        return this.peek().type === "string" ? { by: "random", type: this.next().value } : { by: "random" };
      }
      if (word === null || !Object.hasOwn(NAMED_SELECTORS, word)) throw this.err('Expected a component selector (chosen, this, struck, random ["type"], named("\u2026"), of_type("\u2026"))');
      this.next();
      this.expectPunct("(");
      const text = this.expectString(`a component ${NAMED_SELECTORS[word]}`);
      this.expectPunct(")");
      return { by: word, [NAMED_SELECTORS[word]]: text };
    }
    // What follows `declare` (also the bare statements of a `keyword` block: builtin, counts_as, …).
    // Stage-3 declaration namespace — alternative surface syntax for
    // the record-producing verbs: declare test | status | table_roll |
    // armour_damage | damage | event.
    parseDeclared(atEnd) {
      if (this.isKw("test")) {
        this.next();
        return this.parseRequireTest(atEnd);
      }
      if (this.isKw("status")) {
        this.next();
        return this.parseApplyStatus();
      }
      if (this.isKw("table_roll")) {
        this.next();
        return this.parseRollOn();
      }
      if (this.isKw("armour_damage")) {
        this.next();
        return { type: "Action", action: "corrode", value: this.parseExpr() };
      }
      if (this.isKw("damage")) {
        this.next();
        const value = this.parseExpr();
        let reason = null;
        if (this.isPunct(",")) {
          this.next();
          reason = this.expectString("a reason");
        }
        return { type: "Action", action: "declare_damage", value, reason };
      }
      if (this.isKw("smoke")) {
        this.next();
        const radius = this.parseExpr();
        let duration = null;
        if (this.isKw("duration")) {
          this.next();
          duration = this.parseExpr();
        }
        return { type: "Action", action: "declare_smoke", radius, duration };
      }
      if (this.isKw("scatter_hit")) {
        this.next();
        return { type: "Action", action: "declare_scatter_hit", value: this.parseExpr() };
      }
      if (this.isKw("finding")) {
        this.next();
        const kind = this.expectString("a finding kind");
        if (this.isPunct(",")) this.next();
        const message = this.parseExpr();
        let value = null, expected = null, field = null, source = null;
        for (; ; ) {
          if (this.isKw("value")) {
            this.next();
            value = this.parseExpr();
          } else if (this.isKw("expected")) {
            this.next();
            expected = this.parseExpr();
          } else if (this.isKw("field")) {
            this.next();
            field = this.parseExpr();
          } else if (this.isKw("source")) {
            this.next();
            source = this.expectString("a citation");
          } else break;
        }
        return { type: "Action", action: "declare_finding", kind, message, value, expected, field, source };
      }
      if (this.isKw("modifier")) {
        this.next();
        const target = this.expectString("what the modifier applies to");
        if (this.isPunct(",")) this.next();
        const value = this.parseExpr();
        let core = null, set = null, text = null;
        const meta = {};
        const STR = {
          group: "a modifier group",
          arc: "an arc (prow, port, starboard, aft)",
          action: "an action name",
          gate: "a circumstance name",
          toggle: "a toggle label",
          trigger: "a trigger name",
          receivers: "who receives it",
          component: "a component type"
        };
        const EXPR = /* @__PURE__ */ new Set(["min", "range", "duration"]);
        const FLAG = /* @__PURE__ */ new Set(["against", "shown"]);
        for (; ; ) {
          if (this.isKw("core")) {
            this.next();
            core = this.expectString("a ship stat");
          } else if (this.isKw("set")) {
            this.next();
            set = this.parseExpr();
          } else if (this.isKw("text")) {
            this.next();
            text = this.expectString("the sentence");
          } else {
            const t = this.peek();
            const k = t.type === "ident" ? t.value : null;
            if (k && Object.hasOwn(STR, k)) {
              this.next();
              meta[k] = this.expectString(STR[k]);
            } else if (k && EXPR.has(k)) {
              this.next();
              meta[k] = this.parseExpr();
            } else if (k && FLAG.has(k)) {
              this.next();
              meta[k] = true;
            } else break;
          }
        }
        return { type: "Action", action: "declare_modifier", target, value, core, set, text, meta };
      }
      if (this.isKw("builtin")) {
        this.next();
        const ref = this.expectString("the built-in component's record id");
        const a = { type: "Action", action: "declare_builtin", ref, count: null, at: null, power: null, space: null, locked: false, name: null, text: null };
        for (; ; ) {
          if (this.isKw("count")) {
            this.next();
            a.count = this.parseExpr();
          } else if (this.isKw("at")) {
            this.next();
            a.at = this.expectString('slot locations, e.g. "port,starboard"');
            const n = slotsOf(a.at).length;
            if (n > MAX_BUILTIN_SLOTS) throw this.err(`declare builtin: 'at' names ${n} slots (at most ${MAX_BUILTIN_SLOTS})`);
          } else if (this.isKw("power")) {
            this.next();
            a.power = this.parseExpr();
          } else if (this.isKw("space")) {
            this.next();
            a.space = this.parseExpr();
          } else if (this.isKw("locked")) {
            this.next();
            a.locked = true;
          } else if (this.isKw("name")) {
            this.next();
            a.name = this.expectString("a display name");
          } else if (this.isKw("text")) {
            this.next();
            a.text = this.expectString("the sentence");
          } else break;
        }
        return a;
      }
      if (this.isKw("counts_as")) {
        this.next();
        const cls = this.expectString("a hull class (transport, raider, frigate, light_cruiser, cruiser, \u2026)");
        let forType = null, text = null;
        for (; ; ) {
          if (this.isKw("for")) {
            this.next();
            forType = this.expectString("a component type");
          } else if (this.isKw("text")) {
            this.next();
            text = this.expectString("the sentence");
          } else break;
        }
        return { type: "Action", action: "declare_counts_as", cls, forType, text };
      }
      if (this.isKw("component_modifier")) {
        this.next();
        let by;
        if (this.isKw("type")) by = "type";
        else if (this.isKw("ref")) by = "ref";
        else throw this.err("Expected 'type' or 'ref' after component_modifier");
        this.next();
        const sel = this.expectString(by === "type" ? "a component type" : "a record id");
        const f = this.peek();
        const FIELDS2 = ["power_generated", "power", "space", "capacity_percent"];
        if (f.type !== "ident" || !FIELDS2.includes(f.value)) throw this.err(`Expected a component field (${FIELDS2.join(", ")})`);
        this.next();
        const value = this.parseExpr();
        let text = null;
        if (this.isKw("text")) {
          this.next();
          text = this.expectString("the sentence");
        }
        return { type: "Action", action: "declare_component_modifier", by, sel, field: f.value, value, text };
      }
      if (this.isKw("action_modifier")) {
        this.next();
        const name = this.expectString("an action name");
        const f = this.peek();
        if (f.type !== "ident") throw this.err("Expected what the modifier changes (hull_integrity, test, \u2026)");
        this.next();
        const value = this.parseExpr();
        let text = null;
        if (this.isKw("text")) {
          this.next();
          text = this.expectString("the sentence");
        }
        return { type: "Action", action: "declare_action_modifier", name, field: f.value, value, text };
      }
      if (this.isKw("action")) {
        this.next();
        const name = this.expectString("an action name");
        let text = null;
        if (this.isKw("text")) {
          this.next();
          text = this.expectString("the sentence");
        }
        return { type: "Action", action: "declare_action", name, text };
      }
      if (this.isKw("event")) {
        this.next();
        const name = this.expectString("an event name");
        let text = null;
        if (this.isPunct(",")) {
          this.next();
          text = this.expectString("event description text");
        }
        return { type: "Action", action: "emit", name, text };
      }
      throw this.err("Expected 'test', 'status', 'table_roll', 'armour_damage', 'damage', 'smoke', 'scatter_hit', 'finding', 'modifier', 'builtin', 'counts_as', 'component_modifier', 'action', 'action_modifier' or 'event' after declare");
    }
    // --- declaration bodies (shared by the legacy verbs and `declare …`) ------
    // require_test "Char" <modifier-expr> "on-fail" [avoids_hit] [=> roll_on "T" | apply_status … | damage e]
    //              [on_pass action {";" action}] — the list runs to the end of the clause
    parseRequireTest(atEnd) {
      const characteristic = this.expectString('a characteristic name (e.g. "Toughness")');
      const value = this.parseExpr();
      const onFail = this.expectString("the on-fail consequence text");
      let avoidsHit = false;
      if (this.isKw("avoids_hit")) {
        this.next();
        avoidsHit = true;
      }
      let onFailRollTable = null, onFailApply = null, onFailDamage = null;
      if (this.isOp("=>")) {
        this.next();
        if (this.isKw("damage")) {
          this.next();
          onFailDamage = this.parseExpr();
        } else if (this.isKw("roll_on") || this.isKw("table_roll")) {
          this.next();
          onFailRollTable = this.expectString("a roll_table name");
        } else if (this.isKw("apply_status") || this.isKw("status")) {
          this.next();
          const name = this.expectString("a condition name");
          let value2 = null, duration = null, location = null;
          while (this.isKw("value") || this.isKw("duration") || this.isKw("location")) {
            if (this.isKw("value")) {
              this.next();
              value2 = this.parseExpr();
            } else if (this.isKw("duration")) {
              this.next();
              duration = this.parseExpr();
            } else {
              this.next();
              location = this.parseExpr();
            }
          }
          onFailApply = { name, value: value2, duration, location };
        } else throw this.err("Expected 'roll_on', 'apply_status' or 'damage' after =>");
      }
      let onPass = [];
      if (this.isKw("on_pass")) {
        this.next();
        onPass = this.parseActionList(atEnd);
      }
      return { type: "Action", action: "require_test", characteristic, value, onFail, onFailRollTable, onFailApply, onFailDamage, avoidsHit, onPass };
    }
    // roll_on "Table" [+ <modifier>] [area <expr>] [row "Outcome text"]
    parseRollOn() {
      const table = this.expectString("a roll_table name");
      let value = null, area = null;
      if (this.isOp("+")) {
        this.next();
        value = this.parseExpr();
      }
      if (this.isKw("area")) {
        this.next();
        area = this.parseExpr();
      }
      const action = { type: "Action", action: "roll_on", table, value, area };
      if (this.isKw("row")) {
        this.next();
        action.row = this.expectString("a row's outcome text");
      }
      return action;
    }
    // apply_status "Name" [value e] [duration e] [location e] [, "reason"]
    parseApplyStatus() {
      const name = this.expectString("a status name");
      let value = null, duration = null, location = null, reason = null;
      while (this.isKw("value") || this.isKw("duration") || this.isKw("location")) {
        if (this.isKw("value")) {
          this.next();
          value = this.parseExpr();
        } else if (this.isKw("duration")) {
          this.next();
          duration = this.parseExpr();
        } else {
          this.next();
          location = this.parseExpr();
        }
      }
      if (this.isPunct(",")) {
        this.next();
        reason = this.expectString("a reason");
      }
      return { type: "Action", action: "apply_status", name, value, duration, location, reason };
    }
  };
  function parse(src) {
    return { ...new Parser(tokenize(src)).parseProgram(), text: String(src) };
  }
  function parseEffect(src) {
    const p = new Parser(tokenize(src));
    const action = p.parseEffect(() => p.atEof());
    if (!p.atEof()) throw p.err("Expected one effect and nothing after it");
    return action;
  }

  // api/lib/dsl/interpreter.mjs
  var FACTS = FLAT_FACTS;
  var FUNCTIONS = FLAT_FUNCTIONS;
  var factGetter = (scope, name) => {
    const get = scope ? SCOPED_FACTS[scope]?.[name] : FACTS[name];
    if (!get) {
      throw new DslError(scope ? `Unknown fact '${scope}.${name}'${SCOPE_NAMES.includes(scope) ? "" : ` (unknown scope '${scope}')`}` : `Unknown fact '${name}'`, 0, 0);
    }
    return get;
  };
  var fnGetter = (scope, name) => {
    const fn = scope ? SCOPED_FUNCTIONS[scope]?.[name] : FUNCTIONS[name];
    if (!fn) {
      throw new DslError(scope ? `Unknown function '${scope}.${name}()'${SCOPE_NAMES.includes(scope) ? "" : ` (unknown scope '${scope}')`}` : `Unknown function '${name}()'`, 0, 0);
    }
    return fn;
  };
  function evalNode(node, ctx) {
    switch (node.type) {
      case "Number":
      case "String":
      case "Boolean":
        return node.value;
      case "Dice": {
        let sum = 0;
        for (let k = 0; k < node.count; k++) sum += d(node.sides, ctx.rng, ctx.rollLabel ?? "dsl");
        return sum;
      }
      case "Param":
        return ctx.params?.[node.name] ?? 0;
      case "Identifier":
        return factGetter(node.scope ?? null, node.name)(ctx);
      case "Call":
        return fnGetter(node.scope ?? null, node.name)(ctx, node.args.map((a) => evalNode(a, ctx)));
      case "Unary":
        return node.op === "neg" ? -evalNode(node.operand, ctx) : !evalNode(node.operand, ctx);
      case "Logical":
        return node.op === "and" ? Boolean(evalNode(node.left, ctx)) && Boolean(evalNode(node.right, ctx)) : Boolean(evalNode(node.left, ctx)) || Boolean(evalNode(node.right, ctx));
      case "Comparison": {
        const l = evalNode(node.left, ctx);
        const r = evalNode(node.right, ctx);
        switch (node.op) {
          case "==":
            return l === r;
          case "!=":
            return l !== r;
          case ">":
            return l > r;
          case "<":
            return l < r;
          case ">=":
            return l >= r;
          case "<=":
            return l <= r;
        }
        break;
      }
      case "Binary": {
        const l = evalNode(node.left, ctx);
        const r = evalNode(node.right, ctx);
        switch (node.op) {
          case "+":
            return l + r;
          case "-":
            return l - r;
          case "*":
            return l * r;
          // Integer semantics (Stage 3): division rounds UP — the DH2
          // global rounding rule (p.18). Use floor(a / b) for the rare
          // round-down case; half(n) is ceil(n/2).
          case "/":
            return Math.ceil(l / r);
        }
        break;
      }
    }
    throw new DslError(`Cannot evaluate node '${node.type}'`, 0, 0);
  }
  var evalOrNull = (node, ctx) => node != null ? evalNode(node, ctx) : null;
  var statusFields = (a, ctx) => ({
    name: a.name,
    value: evalOrNull(a.value, ctx),
    duration: evalOrNull(a.duration, ctx),
    location: evalOrNull(a.location, ctx)
  });
  var testFields = (a, ctx) => ({
    characteristic: a.characteristic,
    value: evalNode(a.value, ctx),
    onFail: a.onFail,
    onFailRollTable: a.onFailRollTable ?? null,
    onFailApply: a.onFailApply ? statusFields(a.onFailApply, ctx) : null,
    // LAZY: dice roll only if the test actually fails (Toxified's 1d10)
    onFailDamage: a.onFailDamage ? () => evalNode(a.onFailDamage, ctx) : null,
    // a PASSED test negates the hit entirely (Spray, p.149)
    avoidsHit: !!a.avoidsHit,
    // actions a PASSED test runs, as data: the consumer that resolves the test runs them
    onPass: a.onPass ?? []
  });
  function effectRecord(a, ctx) {
    switch (a.action) {
      case "lose":
        return { kind: "lose", pool: a.pool, amount: evalNode(a.value, ctx), cause: a.cause ?? null };
      case "restore":
        return { kind: "restore", pool: a.pool, amount: evalNode(a.value, ctx) };
      case "component":
        return { kind: "component", selector: { ...a.selector }, ...a.state ? { state: a.state } : { flag: a.flag, on: a.on } };
      case "set_counter":
        return { kind: "counter", name: a.name, op: a.op, value: evalNode(a.value, ctx) };
      case "apply_status":
        return { kind: "status", ...statusFields(a, ctx), reason: a.reason ?? null };
      case "clear_status":
        return { kind: "clear_status", name: a.name };
      case "roll_on":
        return { kind: "table", table: a.table, value: evalOrNull(a.value, ctx) ?? 0, area: evalOrNull(a.area, ctx), row: a.row ?? null };
      case "require_test":
        return { kind: "test", ...testFields(a, ctx) };
      default:
        throw new DslError(`'${a.action}' is not an effect`, 0, 0);
    }
  }
  var KERNEL_VERBS = /* @__PURE__ */ new Set(["apply_status", "clear_status", "roll_on", "require_test"]);
  function applyAction(action, ctx, meta = {}) {
    var _a, _b, _c;
    ctx.rollLabel = meta.ruleName ?? action.name ?? action.action;
    if (ctx.kernel && !SHIP_ACTIONS2.has(action.action)) {
      const instead = shipInstead(action);
      ctx.findings.push({ kind: "unsupported_action", actor: ctx.actorKey, action: verbOf(action), rule: meta.ruleName ?? null, ...instead ? { instead } : {} });
      return;
    }
    if (ctx.kernel && KERNEL_VERBS.has(action.action)) {
      ctx.raised.push(effectRecord(action, ctx));
      return;
    }
    switch (action.action) {
      case "add_modifier":
      case "set_modifier":
        ctx.modifiers[action.name] = evalNode(action.value, ctx);
        break;
      case "cancel_modifier":
        delete ctx.modifiers[action.name];
        break;
      case "set_slot": {
        const slot = SLOT_DEFS[action.slot];
        if (!slot) throw new DslError(`Unknown slot '${action.slot}'`, 0, 0);
        slot.apply(ctx, action.op ?? "=", evalNode(action.value, ctx), meta);
        break;
      }
      case "set_flag": {
        const flag = FLAG_DEFS[action.flag];
        if (!flag) throw new DslError(`Unknown flag '${action.flag}'`, 0, 0);
        flag.apply(ctx);
        break;
      }
      // --- a ship in play: one effect record each, applied by the kernel
      case "lose":
      case "restore":
      case "component":
      case "set_counter":
        (ctx.raised ?? (ctx.raised = [])).push(effectRecord(action, ctx));
        break;
      // --- intercepts (ship_change.BEFORE only, checked at load): what happens to the change in hand
      case "cancel_change":
        ctx.change.cancelled = true;
        break;
      case "reduce_change":
        ((_a = ctx.change).reductions ?? (_a.reductions = [])).push({ by: evalNode(action.value, ctx), min: evalOrNull(action.min, ctx) });
        break;
      case "set_change":
        ctx.change.set = evalNode(action.value, ctx);
        break;
      case "replace_change":
        ctx.change.replacement = effectRecord(action.effect, ctx);
        break;
      case "multiply_hits":
        ctx.additionalHits = (ctx.additionalHits || 0) * evalNode(action.value, ctx);
        break;
      case "floor_die": {
        const n = evalNode(action.value, ctx);
        ctx.proven = n;
        ctx.dieTransforms.push((v) => v < n ? n : v);
        break;
      }
      case "cap_die": {
        const n = evalNode(action.value, ctx);
        ctx.primitive = n;
        ctx.dieTransforms.push((v) => v > n ? n : v);
        break;
      }
      case "emit":
        ctx.effects.push({ name: action.name, effect: action.text ?? "" });
        break;
      case "suppress":
        (ctx.suppressed ?? (ctx.suppressed = /* @__PURE__ */ new Set())).add(action.name);
        break;
      case "bump_quality": {
        const by = evalNode(action.value, ctx);
        const list = ctx.qualities ?? [];
        const idx = list.findIndex((q) => nameOf(q).toLowerCase().startsWith(String(action.name).toLowerCase()));
        if (idx >= 0) {
          const cur = qualityLevel([list[idx]], action.name, 0);
          ctx.qualities = list.map((q, i) => i === idx ? { name: action.name, level: cur + by } : q);
          (ctx.effects ?? (ctx.effects = [])).push({ name: `${action.name} \u2191`, effect: `${action.name} (${cur}) \u2192 (${cur + by})` });
        }
        break;
      }
      case "add_quality": {
        const list = ctx.qualities ?? [];
        if (!list.some((q) => nameOf(q).toLowerCase().startsWith(String(action.name).toLowerCase()))) {
          ctx.qualities = [...list, { name: action.name, level: null }];
        }
        break;
      }
      case "require_test": {
        const { value, ...fields } = testFields(action, ctx);
        ctx.targetEffects.tests.push({ source: meta.ruleName ?? meta.penKey, ...fields, modifier: value });
        break;
      }
      case "declare_damage":
        (ctx.declaredDamage ?? (ctx.declaredDamage = [])).push({
          source: meta.ruleName ?? meta.penKey,
          amount: evalNode(action.value, ctx),
          reason: action.reason ?? null
        });
        break;
      case "declare_smoke":
        (ctx.smokeScreens ?? (ctx.smokeScreens = [])).push({
          source: meta.ruleName ?? meta.penKey,
          radius: evalNode(action.radius, ctx),
          duration: action.duration != null ? evalNode(action.duration, ctx) : null
        });
        break;
      case "declare_finding":
        (ctx.findings ?? (ctx.findings = [])).push({
          kind: action.kind,
          message: evalNode(action.message, ctx),
          value: action.value ? evalNode(action.value, ctx) : null,
          expected: action.expected ? evalNode(action.expected, ctx) : null,
          field: action.field ? evalNode(action.field, ctx) : null,
          source: action.source ?? null,
          part: ctx.part?.name ?? null,
          partIndex: ctx.part?.index ?? null,
          rule: meta.ruleName ?? null
        });
        break;
      case "declare_modifier":
        {
          const m = {
            target: action.target,
            delta: evalNode(action.value, ctx),
            core: action.core ?? null,
            set: action.set ? evalNode(action.set, ctx) : null,
            text: action.text ?? null
          };
          for (const [k, v] of Object.entries(action.meta ?? {})) m[k] = v && typeof v === "object" ? evalNode(v, ctx) : v;
          (ctx.declaredModifiers ?? (ctx.declaredModifiers = [])).push(m);
        }
        break;
      case "modify":
        (ctx.declaredModifiers ?? (ctx.declaredModifiers = [])).push({
          ...action.template,
          delta: evalNode(action.value, ctx),
          ...action.set ? { set: evalNode(action.set, ctx) } : {},
          ...action.min ? { min: evalNode(action.min, ctx) } : {}
        });
        break;
      case "note":
        (ctx.declaredModifiers ?? (ctx.declaredModifiers = [])).push({ target: action.label ?? "Note", delta: 0, core: null, set: null, text: action.text, group: action.group ?? "Notes", shown: true, note: true });
        break;
      // ship_build.HULL declarations (2026-12-22): ship facts, read by every later phase and by the consumer
      case "declare_builtin":
      case "declare_counts_as":
      case "declare_component_modifier":
      case "declare_action":
      case "declare_action_modifier": {
        const facts = ctx.shipFactsOut ?? (ctx.shipFactsOut = emptyShipFacts());
        const src = { source: ctx.part?.name ?? null, rule: meta.ruleName ?? null };
        const num2 = (n) => n ? evalNode(n, ctx) : null;
        if (action.action === "declare_builtin") {
          facts.builtIns.push({
            ref: action.ref,
            count: num2(action.count) ?? 1,
            at: slotsOf(action.at),
            power: num2(action.power),
            space: num2(action.space) ?? 0,
            locked: !!action.locked,
            name: action.name,
            text: action.text,
            ...src
          });
        } else if (action.action === "declare_counts_as") {
          facts.grants.push({ cls: String(action.cls).toLowerCase(), forType: action.forType, text: action.text, ...src });
        } else if (action.action === "declare_component_modifier") {
          facts.componentModifiers.push({ by: action.by, sel: action.sel, field: action.field, value: evalNode(action.value, ctx), text: action.text, ...src });
        } else if (action.action === "declare_action") {
          facts.actions.push({ name: action.name, text: action.text, ...src });
        } else {
          facts.actionModifiers.push({ action: action.name, field: action.field, value: evalNode(action.value, ctx), text: action.text, ...src });
        }
        break;
      }
      case "declare_scatter_hit":
        ctx.hitScatterDistance = Math.max(0, evalNode(action.value, ctx));
        break;
      case "roll_on":
        (ctx.tableRolls ?? (ctx.tableRolls = [])).push({
          source: meta.ruleName ?? meta.penKey,
          table: action.table,
          modifier: action.value != null ? evalNode(action.value, ctx) : 0,
          area: action.area != null ? evalNode(action.area, ctx) : null,
          row: action.row ?? null
        });
        break;
      case "corrode":
        ((_b = ctx.targetEffects).armour ?? (_b.armour = [])).push({ source: meta.ruleName ?? meta.penKey, amount: evalNode(action.value, ctx) });
        break;
      case "apply_status":
        ctx.targetEffects.statuses.push({
          source: meta.ruleName ?? meta.penKey,
          status: action.name,
          value: action.value != null ? evalNode(action.value, ctx) : null,
          duration: action.duration != null ? evalNode(action.duration, ctx) : null,
          location: action.location != null ? evalNode(action.location, ctx) : null,
          reason: action.reason ?? null
        });
        break;
      case "clear_status":
        ((_c = ctx.targetEffects).cleared ?? (_c.cleared = [])).push({ status: action.name });
        break;
      default:
        throw new DslError(`Unknown action '${action.action}'`, 0, 0);
    }
  }
  function collectNames(node, acc = { facts: /* @__PURE__ */ new Set(), calls: /* @__PURE__ */ new Set(), scopedFacts: /* @__PURE__ */ new Set(), scopedCalls: /* @__PURE__ */ new Set(), callNodes: [] }) {
    if (!node || typeof node !== "object") return acc;
    switch (node.type) {
      case "Identifier":
        if (node.scope) acc.scopedFacts.add(`${node.scope}.${node.name}`);
        else acc.facts.add(node.name);
        break;
      case "Call":
        if (node.scope) acc.scopedCalls.add(`${node.scope}.${node.name}`);
        else acc.calls.add(node.name);
        (acc.callNodes ?? (acc.callNodes = [])).push(node);
        node.args.forEach((a) => collectNames(a, acc));
        break;
      case "Logical":
      case "Comparison":
      case "Binary":
        collectNames(node.left, acc);
        collectNames(node.right, acc);
        break;
      case "Unary":
        collectNames(node.operand, acc);
        break;
    }
    return acc;
  }

  // api/lib/dsl/compiler.mjs
  var KNOWN_CHECKPOINTS = new Set(Object.values(CHECKPOINTS));
  var NO_REGISTERS = new Registers();
  var TYPED = /* @__PURE__ */ new Set(["modify", "note"]);
  var isShipChange = (checkpoint) => checkpoint.startsWith("ship_change.");
  var isInPlay = (checkpoint) => isShipChange(checkpoint) || checkpoint.startsWith("upkeep.");
  var ASK_INSTEAD = { status: 'has_condition("\u2026")', arc: 'relation.arc == "\u2026"', within: "relation.range <= n" };
  var slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  var ARG_LISTS = Object.fromEntries(FUNCTION_DEFS.filter((d2) => d2.params.some((p) => p.oneOf)).map((d2) => [d2.name, d2.params.map((p) => p.oneOf ? { names: p.oneOf, single: !!p.single } : null)]));
  var SIGNATURES = Object.fromEntries(FUNCTION_DEFS.map((d2) => [d2.name, d2.signature]));
  var arityPhrase = ({ min, max }) => {
    const plural = (n) => `${n} argument${n === 1 ? "" : "s"}`;
    return min === max ? plural(min) : `${min} or ${plural(max)}`;
  };
  var collectFromValue = (v, acc) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const x of v) collectFromValue(x, acc);
      return;
    }
    if (typeof v.type === "string") {
      collectNames(v, acc);
      return;
    }
    for (const x of Object.values(v)) collectFromValue(x, acc);
  };
  var collectFromAction = (a, acc) => {
    for (const [k, v] of Object.entries(a)) {
      if (k === "type" || k === "action" || k === "selector") continue;
      collectFromValue(v, acc);
    }
  };
  var withNested = (actions) => actions.flatMap((a) => [a, ...withNested(a.onPass ?? []), ...withNested(a.effect ? [a.effect] : [])]);
  var refuseIntercept = (a, label, where) => {
    throw new DslError(`'${INTERCEPTS[a.action]}' may be used only in a rule at ship_change.BEFORE, not in ${label}`, where.line, where.col);
  };
  function checkVerbs(rule, checkpoint, actions) {
    const inRule = `rule "${rule.name}" (at ${rule.on})`;
    const onlyShips = isShipChange(checkpoint) || checkpoint === CHECKPOINTS.UPKEEP_ROUND_START || rule.keyword && isInPlay(checkpoint);
    for (const a of actions) {
      if (onlyShips && !SHIP_ACTIONS2.has(a.action)) {
        const instead = shipInstead(a);
        throw new DslError(`'${verbOf(a)}' has no meaning for a ship in play, in ${inRule}${instead ? `: write ${instead}` : ""}`, rule.line, rule.col);
      }
      if (SHIP_ONLY_ACTIONS.has(a.action) && !isInPlay(checkpoint)) {
        throw new DslError(`'${verbOf(a)}' changes a ship in play: it may be used only in a rule at ship_change.* or upkeep.*, not in ${inRule}`, rule.line, rule.col);
      }
    }
  }
  function checkBranches(branches, where) {
    const names = { facts: /* @__PURE__ */ new Set(), calls: /* @__PURE__ */ new Set(), scopedFacts: /* @__PURE__ */ new Set(), scopedCalls: /* @__PURE__ */ new Set(), callNodes: [] };
    for (const br of branches) {
      if (br.when) collectNames(br.when, names);
      for (const a of withNested(br.actions)) collectFromAction(a, names);
    }
    for (const f of names.facts) {
      if (!(f in FACTS)) throw new DslError(`Unknown fact '${f}' in ${where.label}`, where.line, where.col);
    }
    for (const c of names.calls) {
      if (c in FUNCTIONS) continue;
      const instead = where.inPlay && Object.hasOwn(ASK_INSTEAD, c) ? `: ${c}() belongs to the condition of a \`modify\`; here, ask ${ASK_INSTEAD[c]}` : "";
      throw new DslError(`Unknown function '${c}()' in ${where.label}${instead}`, where.line, where.col);
    }
    for (const sf of names.scopedFacts) {
      const [scope, f] = sf.split(".");
      if (!SCOPE_NAMES.includes(scope)) throw new DslError(`Unknown scope '${scope}' in ${where.label} (scopes: ${SCOPE_NAMES.join(", ")})`, where.line, where.col);
      if (!(f in SCOPED_FACTS[scope])) throw new DslError(`Fact '${f}' is not available in scope '${scope}' in ${where.label}`, where.line, where.col);
    }
    for (const sc of names.scopedCalls) {
      const [scope, c] = sc.split(".");
      if (!SCOPE_NAMES.includes(scope)) throw new DslError(`Unknown scope '${scope}' in ${where.label} (scopes: ${SCOPE_NAMES.join(", ")})`, where.line, where.col);
      if (!(c in SCOPED_FUNCTIONS[scope])) throw new DslError(`Function '${c}()' is not available in scope '${scope}' in ${where.label}`, where.line, where.col);
    }
    for (const node of names.callNodes) {
      const arity = FUNCTION_ARITY[node.name];
      if (!arity) continue;
      (ARG_LISTS[node.name] ?? []).forEach((list, i) => {
        const arg = node.args[i];
        if (!list || arg?.type !== "String") return;
        for (const v of list.single ? [arg.value] : arg.value.split(",").map((x) => x.trim()).filter(Boolean)) {
          if (!list.names.includes(v)) throw new DslError(`${node.name}(): unknown name "${v}" in ${where.label} (one of: ${list.names.join(", ")})`, where.line, where.col);
        }
      });
      const got = node.args.length;
      if (got < arity.min || got > arity.max) {
        throw new DslError(
          `Function '${node.name}()' expects ${arityPhrase(arity)}, got ${got} in ${where.label} (signature: ${SIGNATURES[node.name]})`,
          where.line,
          where.col
        );
      }
    }
    for (const br of branches) {
      for (const a of withNested(br.actions)) {
        if (a.action === "set_slot") {
          const slot = SLOT_DEFS[a.slot];
          if (!slot) throw new DslError(`Unknown slot '${a.slot}' in ${where.label} (slots: ${Object.keys(SLOT_DEFS).join(", ")})`, where.line, where.col);
          const op = a.op ?? "=";
          if (!slot.modes.includes(op)) throw new DslError(`Slot '${a.slot}' does not support '${op}' in ${where.label} (modes: ${slot.modes.join(", ")})`, where.line, where.col);
        } else if (a.action === "set_flag" && !FLAG_DEFS[a.flag]) {
          throw new DslError(`Unknown flag '${a.flag}' in ${where.label} (flags: ${Object.keys(FLAG_DEFS).join(", ")})`, where.line, where.col);
        }
      }
    }
  }
  function checkLooseBranches(branches, where) {
    for (const br of branches) {
      const typed = withNested(br.actions).find((a) => TYPED.has(a.action));
      if (typed) throw new DslError(`'${typed.action}' belongs in a rule at ship_build.MODIFIERS, not in ${where.label}`, where.line, where.col);
      const intercept2 = withNested(br.actions).find((a) => INTERCEPTS[a.action]);
      if (intercept2) refuseIntercept(intercept2, where.label, where);
    }
    checkBranches(branches, { ...where, inPlay: true });
  }
  var rollsDice = (x) => !!x && typeof x === "object" && (x.type === "Dice" || x.type === "Call" && x.name === "chance" || Object.values(x).some(rollsDice));
  function compileRule(rule, pkg = null, registers = NO_REGISTERS) {
    const checkpoint = rule.on?.startsWith("attack.") ? rule.on.slice("attack.".length) : rule.on;
    if (!KNOWN_CHECKPOINTS.has(checkpoint)) {
      throw new DslError(`Unknown checkpoint '${rule.on}' in rule "${rule.name}"`, rule.line, rule.col);
    }
    if (checkpoint.startsWith("ship_build.") && rollsDice(rule.branches)) {
      throw new DslError(`A rule at ${rule.on} cannot roll dice (rule "${rule.name}"): only \`modify \u2026\` may carry a die, as its value`, rule.line, rule.col);
    }
    for (const br of rule.branches) {
      const typed = br.actions.filter((a) => TYPED.has(a.action));
      const inner = br.actions.flatMap((a) => withNested([a]).slice(1));
      const nested = inner.find((a) => TYPED.has(a.action));
      if (nested) throw new DslError(`'${nested.action}' belongs in a rule at ship_build.MODIFIERS, not in an on_pass list in rule "${rule.name}"`, rule.line, rule.col);
      const late = inner.find((a) => INTERCEPTS[a.action]);
      if (late) refuseIntercept(late, `an on_pass list in rule "${rule.name}"`, rule);
      const intercept2 = br.actions.find((a) => INTERCEPTS[a.action]);
      if (intercept2 && checkpoint !== CHECKPOINTS.SHIP_CHANGE_BEFORE) refuseIntercept(intercept2, `rule "${rule.name}" (at ${rule.on})`, rule);
      checkVerbs(rule, checkpoint, withNested(br.actions).filter((a) => !TYPED.has(a.action)));
      if (!typed.length || br._typed) continue;
      if (checkpoint !== CHECKPOINTS.SHIP_MODIFIERS) throw new DslError(`'${typed[0].action}' belongs at ship_build.MODIFIERS, not '${rule.on}', in rule "${rule.name}"`, rule.line, rule.col);
      if (typed.length !== br.actions.length) throw new DslError(`A branch that uses 'modify' or 'note' may hold nothing else in rule "${rule.name}" (put other actions in their own 'then')`, rule.line, rule.col);
      const { when, condition } = liftConditions(br.when, registers, rule);
      br.when = when;
      for (const a of typed) {
        a.condition = condition;
        checkTypedAction(a, registers, rule);
        if (a.action === "modify") a.template = typedItem(a, { delta: 0, registers });
      }
      br._typed = true;
    }
    checkBranches(rule.branches, { label: `rule "${rule.name}"`, line: rule.line, col: rule.col, inPlay: isInPlay(checkpoint) });
    const ruleId = slug(rule.name);
    const meta = { penKey: ruleId.replace(/-/g, " "), ruleName: rule.name };
    const multi = rule.branches.length > 1;
    return rule.branches.map((br, i) => ({
      id: multi ? `${ruleId}#${i + 1}` : ruleId,
      ruleId,
      // Stable qualified id — unique across packages (Stage 5 layering keys on
      // this; ruleId stays the toggle key for back-compat).
      qualifiedId: pkg?.name ? `${pkg.name}/${ruleId}` : ruleId,
      name: rule.name,
      tier: rule.tier ?? null,
      source: rule.kind,
      checkpoint,
      priority: rule.priority ?? 0,
      // branch order preserved by insertion order
      // layered-registry override (Phase 3): qualified/rule ids this rule replaces
      replaces: rule.replaces ?? null,
      // Provenance (Stage 0): rule meta + the file's package header.
      page: rule.meta?.page ?? null,
      ref: rule.meta?.ref ?? null,
      package: pkg?.name ?? null,
      system: pkg?.system ?? null,
      sourceBook: rule.meta?.source ?? pkg?.source ?? null,
      // Declared phases (meta { phase "…" }): null = untagged.
      phases: rule.meta?.phases ? [...rule.meta.phases] : null,
      // meta { always }: bound to a component, it runs in play even while that component does not work.
      always: !!rule.meta?.always,
      // A `keyword` block's rules: its name and the parameters its carrier supplies (part.params[ref]).
      keyword: rule.keyword ?? null,
      params: rule.params?.length ? rule.params.map((p) => ({ ...p })) : null,
      when: br.when ? (ctx) => Boolean(evalNode(br.when, ctx)) : void 0,
      apply: (ctx) => {
        for (const a of br.actions) applyAction(a, ctx, meta);
      }
    }));
  }
  function effectsForPhase(effects, phase, { untagged = false } = {}) {
    return effects.filter((e) => e.phases ? e.phases.includes(phase) : untagged);
  }
  function compile(src, { registers = null } = {}) {
    const program = typeof src === "string" ? parse(src) : src;
    const regs = (registers ?? new Registers()).add(program);
    for (const { effects, where } of exampleEffects(program)) checkLooseBranches([{ actions: effects }], where);
    return program.rules.flatMap((r) => compileRule(r, program.package ?? null, regs));
  }
  var exampleEffects = (program) => (program.keywords ?? []).flatMap((k) => k.examples.flatMap((ex) => (ex.given.play ?? []).filter((x) => x.action).map(({ action }) => ({ effects: [action], where: { label: `example "${ex.label}" of keyword "${k.name}"`, line: ex.line, col: ex.col } }))));
  function compileRegisters(sources) {
    const programs = sources.map((s) => typeof s === "string" ? parse(s) : s);
    const registers = new Registers();
    for (const p of programs) registers.add(p);
    return { programs, registers };
  }
  var REGISTERED_CALLS = { counter: "counter", status: "status" };
  var REGISTERED_VERBS = { set_counter: "counter", apply_status: "status", clear_status: "status" };
  var SHIP_CONDITIONS = ["Crippled", "Fire Aboard"].map(normName);
  function checkPlayNames(program, registers, { tables = [] } = {}) {
    const known = new Set(tables.map((name) => name.toLowerCase()));
    const checkTable = (name, where) => {
      if (!name || !known.size || known.has(name.toLowerCase())) return;
      throw new DslError(`"${name}" is not a roll_table of this rule set in ${where} (known: ${tables.slice(0, 12).join(", ")}${tables.length > 12 ? ", \u2026" : ""})`, where.line, where.col);
    };
    const at = (label, { line, col }) => ({ line, col, toString: () => label });
    const check2 = (kind, name, where) => {
      if (kind === "counter" || registers.kinds.get(kind).size) checkRegistered(registers, kind, name, where);
    };
    const visit = (branches, where) => {
      for (const br of branches) {
        const names = { facts: /* @__PURE__ */ new Set(), calls: /* @__PURE__ */ new Set(), scopedFacts: /* @__PURE__ */ new Set(), scopedCalls: /* @__PURE__ */ new Set(), callNodes: [] };
        if (br.when) collectNames(br.when, names);
        for (const status of br.statuses ?? []) check2("status", status, where);
        for (const a of br.actions ?? []) collectFromAction(a, names);
        for (const a of withNested(br.actions ?? [])) {
          if (Object.hasOwn(REGISTERED_VERBS, a.action)) check2(REGISTERED_VERBS[a.action], a.name, where);
          if (a.onFailApply) check2("status", a.onFailApply.name, where);
          if (a.action === "lose" && a.cause) check2("loss_cause", a.cause, where);
          if (a.action === "require_test") check2("skill", a.characteristic, where);
          if (a.action === "roll_on") checkTable(a.table, where);
          checkTable(a.onFailRollTable, where);
          for (const c of conditionAtoms(a.condition)) {
            if (c.counter) check2("counter", c.counter, where);
            if (c.status) check2("status", c.status, where);
          }
        }
        for (const { name, scope, args } of names.callNodes) {
          if (!scope && Object.hasOwn(REGISTERED_CALLS, name) && args[0]?.type === "String") check2(REGISTERED_CALLS[name], args[0].value, where);
          if (!scope && name === "has_condition" && args[0]?.type === "String" && !SHIP_CONDITIONS.includes(normName(args[0].value))) check2("status", args[0].value, where);
        }
      }
    };
    for (const r of program.rules) visit(r.branches, at(`rule "${r.name}"`, r));
    for (const t of program.tables ?? []) visit(t.rows, at(`table "${t.name}"`, t));
    for (const a of program.actions ?? []) {
      for (const { skill } of [a.test, a.test?.opposed].filter(Boolean)) check2("skill", skill, at(`action "${a.name}"`, a));
      visit([{ when: a.test?.modifier }, ...Object.values(a.outcomes ?? {}).map((actions) => ({ actions: actions ?? [] }))], at(`action "${a.name}"`, a));
    }
    for (const { effects, where } of exampleEffects(program)) visit([{ actions: effects }], at(where.label, where));
  }
  function programInfo(src) {
    const program = typeof src === "string" ? parse(src) : src;
    return {
      dslVersion: program.dslVersion ?? 1,
      package: program.package ? { name: program.package.name, system: program.package.system, source: program.package.source, requires: program.package.requires ?? [] } : null
    };
  }
  function compileTable(table) {
    const rows = table.rows.map((r) => ({ ...r, actions: r.actions ?? [] })).sort((a, b) => a.lo - b.lo);
    for (const r of rows) {
      if (r.hi < r.lo) throw new DslError(`Table "${table.name}" has a reversed range ${r.lo}-${r.hi}`, table.line, table.col);
    }
    checkLooseBranches(rows, { label: `table "${table.name}"`, line: table.line, col: table.col });
    return { name: table.name, die: table.die, rows };
  }
  function compileTables(src) {
    const program = typeof src === "string" ? parse(src) : src;
    return (program.tables ?? []).map(compileTable);
  }
  function compileSpecLists(src, base = []) {
    const program = typeof src === "string" ? parse(src) : src;
    const merged = new Map(base.map((l) => [l.name.toLowerCase(), { name: l.name, options: [...l.options], open: !!l.open }]));
    for (const sl of program.specLists ?? []) {
      const key = sl.name.toLowerCase();
      const prev = merged.get(key);
      if (!prev) {
        merged.set(key, { name: sl.name, options: [...sl.options], open: !!sl.open });
        continue;
      }
      for (const o of sl.options) if (!prev.options.some((x) => x.toLowerCase() === o.toLowerCase())) prev.options.push(o);
      prev.open = prev.open || !!sl.open;
    }
    return [...merged.values()];
  }
  function compileActions(src, { system = null, fallback = "dh2" } = {}) {
    const program = typeof src === "string" ? parse(src) : src;
    const line = system ?? program.package?.system ?? fallback;
    const policy = policyFor(line);
    const types = policy.actionTypes;
    return (program.actions ?? []).map((a) => {
      if (!types.includes(a.actionType)) {
        const at = a.typeAt ?? a;
        throw new DslError(`Expected an action type (${types.join(" | ")}) for system "${policy.system}"`, at.line, at.col);
      }
      const test = a.test ?? null;
      const outcomes = {
        success: a.outcomes?.success ?? [],
        perDegree: a.outcomes?.perDegree ?? [],
        failure: a.outcomes?.failure ?? []
      };
      checkLooseBranches(
        [{ when: test?.modifier, actions: [] }, ...Object.values(outcomes).map((actions) => ({ actions }))],
        { label: `action "${a.name}"`, line: a.line, col: a.col }
      );
      return {
        name: a.name,
        type: a.actionType,
        subtypes: a.subtypes ?? [],
        system: line,
        granted: a.granted ?? false,
        page: a.meta?.page ?? null,
        inputs: a.inputs ?? [],
        test,
        outcomes
      };
    });
  }
  function referencedNames(src) {
    const program = typeof src === "string" ? parse(src) : src;
    const buckets = { talents: /* @__PURE__ */ new Set(), traits: /* @__PURE__ */ new Set(), qualities: /* @__PURE__ */ new Set(), conditions: /* @__PURE__ */ new Set(), circumstances: /* @__PURE__ */ new Set(), configurations: /* @__PURE__ */ new Set() };
    const byFn = {
      has_talent: "talents",
      has_trait: "traits",
      has_quality: "qualities",
      has_condition: "conditions",
      has_status: "conditions",
      has_circumstance: "circumstances",
      configuration: "configurations",
      firing_mode: "configurations"
    };
    const visit = (node) => {
      if (!node || typeof node !== "object") return;
      if (node.type === "Call") {
        const lit = node.args[0]?.type === "String" ? node.args[0].value : null;
        const bucket = byFn[node.name];
        if (lit && bucket) buckets[bucket].add(lit);
        node.args.forEach(visit);
      } else {
        for (const k of ["left", "right", "operand"]) if (node[k]) visit(node[k]);
      }
    };
    for (const rule of program.rules) {
      for (const br of rule.branches) {
        if (br.when) visit(br.when);
        for (const a of br.actions) if (a.value) visit(a.value);
      }
    }
    return {
      talents: [...buckets.talents].sort(),
      traits: [...buckets.traits].sort(),
      qualities: [...buckets.qualities].sort(),
      conditions: [...buckets.conditions].sort(),
      circumstances: [...buckets.circumstances].sort(),
      configurations: [...buckets.configurations].sort()
    };
  }
  function valuedNames(src) {
    const program = typeof src === "string" ? parse(src) : src;
    const LEVEL_FNS = /* @__PURE__ */ new Set(["quality_level", "trait_level", "circumstance_severity", "condition_severity"]);
    const valued = /* @__PURE__ */ new Set();
    const visit = (node) => {
      if (!node || typeof node !== "object") return;
      if (node.type === "Call") {
        if (LEVEL_FNS.has(node.name)) {
          const lit = node.args[0]?.type === "String" ? node.args[0].value : null;
          if (lit) valued.add(lit);
        }
        node.args.forEach(visit);
      } else {
        for (const k of ["left", "right", "operand"]) if (node[k]) visit(node[k]);
      }
    };
    for (const rule of program.rules) {
      for (const br of rule.branches) {
        if (br.when) visit(br.when);
        for (const a of br.actions) if (a.value) visit(a.value);
      }
    }
    return [...valued].sort();
  }

  // api/lib/rules/combat-actions.mjs
  var COMBAT_ACTIONS = {
    "Standard Attack": { modifier: 10, rate: "single", melee: true, ranged: true },
    "All Out Attack": { modifier: 30, rate: "single", melee: true, ranged: false },
    "Charge": { modifier: 20, rate: "single", melee: true, ranged: false },
    "Called Shot": { modifier: -20, rate: "single", melee: true, ranged: true },
    "Swift Attack": { modifier: 0, rate: "semi", melee: true, ranged: false, cap: "wsb", talent: "Swift Attack" },
    "Lightning Attack": { modifier: -10, rate: "full", melee: true, ranged: false, cap: "wsb", talent: "Lightning Attack" },
    "Semi-Auto Burst": { modifier: 0, rate: "semi", melee: false, ranged: true },
    "Full Auto Burst": { modifier: -10, rate: "full", melee: false, ranged: true },
    "Suppressing Fire (Semi)": { modifier: -20, rate: "semi", melee: false, ranged: true },
    "Suppressing Fire (Full)": { modifier: -20, rate: "full", melee: false, ranged: true, hitAccrual: "semi" }
  };
  var RANGE_BANDS = {
    "Melee": 0,
    "Point Blank": 30,
    "Short Range": 10,
    "Normal Range": 0,
    "Long Range": -10,
    "Extreme Range": -30
  };
  var AIM_MODES = { "None": 0, "Half": 10, "Full": 20 };
  var normKey = (s) => String(s ?? "").toLowerCase().replace(/[\s_-]+/g, "");
  var canonicalAction = (name) => {
    const k = normKey(name);
    for (const key of Object.keys(COMBAT_ACTIONS)) if (normKey(key) === k) return key;
    return null;
  };
  var combatActionEffects = [
    {
      id: "action-modifier",
      source: "combat-action",
      checkpoint: CHECKPOINTS.MODIFIERS,
      priority: 0,
      apply: (ctx) => {
        ctx.modifiers.attack = ctx.actionInfo.modifier;
      }
    },
    {
      id: "aim-modifier",
      source: "combat-action",
      checkpoint: CHECKPOINTS.MODIFIERS,
      priority: 10,
      // Aim only helps if you actually aimed, and is cancelled by All Out Attack.
      when: (ctx) => ctx.aimValue > 0 && ctx.action !== "All Out Attack",
      apply: (ctx) => {
        ctx.modifiers.aim = ctx.aimValue;
      }
    },
    {
      id: "range-modifier",
      source: "combat-action",
      checkpoint: CHECKPOINTS.MODIFIERS,
      priority: 20,
      // Only a non-zero band shifts the target (Normal Range / Melee are 0).
      when: (ctx) => !!RANGE_BANDS[ctx.rangeBand],
      apply: (ctx) => {
        ctx.modifiers.range = RANGE_BANDS[ctx.rangeBand];
      }
    },
    {
      id: "custom-modifier",
      source: "combat-action",
      checkpoint: CHECKPOINTS.MODIFIERS,
      priority: 30,
      when: (ctx) => !!ctx.input.customModifier,
      apply: (ctx) => {
        ctx.modifiers.modifier = Number(ctx.input.customModifier) || 0;
      }
    },
    {
      id: "all-out-attack",
      source: "combat-action",
      checkpoint: CHECKPOINTS.POST_ROLL,
      priority: 30,
      when: (ctx) => ctx.action === "All Out Attack",
      apply: (ctx) => ctx.effects.push({
        name: "All Out Attack",
        effect: "The character cannot attempt Evasion reactions until the beginning of his next turn."
      })
    }
  ];

  // api/lib/rules/quality-conflicts.mjs
  var EXCLUSION_GROUPS = [
    { axis: "accuracy", members: ["Accurate", "Inaccurate"] },
    { axis: "reliability", members: ["Reliable", "Unreliable"] },
    { axis: "wieldiness", members: ["Unwieldy", "Unbalanced", "Balanced"] }
  ];
  function findQualityConflicts(qualities = []) {
    const out = [];
    for (const g of EXCLUSION_GROUPS) {
      const present = g.members.filter((m) => hasQuality(qualities, m));
      if (present.length > 1) out.push({ axis: g.axis, members: present });
    }
    return out;
  }
  var qualityConflictEffects = [
    {
      id: "quality-conflict-check",
      source: "mechanic",
      name: "Quality conflict check",
      checkpoint: CHECKPOINTS.POST_ROLL,
      priority: -100,
      when: (ctx) => findQualityConflicts(ctx.qualities).length > 0,
      apply: (ctx) => {
        for (const c of findQualityConflicts(ctx.qualities)) {
          (ctx.effects ?? (ctx.effects = [])).push({
            name: "Quality conflict",
            effect: `Mutually-exclusive ${c.axis} qualities on one weapon: ${c.members.join(" + ")}. These are opposed in DH2 RAW \u2014 a weapon should carry at most one. Their rules will both fire and may compound; correct the weapon data.`
          });
        }
      }
    }
  ];

  // .build/sources.browser.mjs
  var ruleSources = { "weapon-qualities.dsl": 'dsl 3\npackage "dh2.core.weapon-qualities" {\n  system "dh2"\n  source "Dark Heresy 2e Core Rulebook"\n}\n\n# DH2 weapon qualities \u2014 authored in the trait DSL.\n#\n# This file IS the interpretation of the DH2 weapon special qualities; it is\n# data, fully separated from the roll engine. It is compiled to checkpoint\n# effects at load time (see lib/rules/index.mjs) and was previously the native\n# module lib/rules/weapon-qualities.mjs \u2014 re-authoring it here dogfoods the DSL.\n#\n# Priorities mirror the original native ordering.\n\n# --- dice pool ---------------------------------------------------------------\nquality "Tearing" {\n  meta { page 150 }\n  on DAMAGE_POOL\n  priority 10\n  when has_quality("Tearing")\n  then set extra_dice += 1; flag keep_highest          # roll one extra die, keep the original count highest\n}\n\n# --- per-die adjustment + Righteous Fury threshold ---------------------------\nquality "Vengeful" {\n  meta { page 150 }\n  on DIE_ADJUST\n  priority 0\n  when has_quality("Vengeful")\n  then set rf_threshold = quality_level("Vengeful", 9)\n}\n\nquality "Proven" {\n  meta { page 148 }\n  on DIE_ADJUST\n  priority 10\n  when has_quality("Proven")\n  then floor_die quality_level("Proven", 2)\n}\n\nquality "Primitive" {\n  meta { page 148 }\n  on DIE_ADJUST\n  priority 20\n  when has_quality("Primitive")\n  then cap_die quality_level("Primitive", 7)\n}\n\n# --- Accurate (DH2 core p.150) ----------------------------------------------\n# Requires the Aim action. Two rules share the name "Accurate" so a single\n# toggle controls both halves of the quality:\n#   1) +10 to hit while aiming (on top of the aim bonus);\n#   2) +1d10 damage per two DoS (max +2d10) on an aimed single shot.\nquality "Accurate" {\n  meta { page 145 }\n  on MODIFIERS\n  priority 50\n  when has_quality("Accurate") and (half_aim or full_aim)\n  then add modifier "accurate_aim" = 10\n}\n\nquality "Accurate" {\n  meta { page 145 }\n  on DAMAGE_MODS\n  priority 10\n  when has_quality("Accurate") and (half_aim or full_aim) and (action == "Standard Attack" or action == "Called Shot") and dos >= 3\n    then add modifier "accurate" = 1d10\n  when has_quality("Accurate") and (half_aim or full_aim) and (action == "Standard Attack" or action == "Called Shot") and dos >= 5\n    then add modifier "accurate x 2" = 1d10\n}\n\n# --- Inaccurate (DH2 core p.146) --------------------------------------------\n# The opposite of Accurate: the character gains NO benefit from the Aim action\n# with this weapon. The aim bonus is injected by the combat-action `aim-modifier`\n# effect at MODIFIERS priority 10 (and Accurate adds "accurate_aim" at 50); this\n# runs at priority 100 (canceller convention) to strip the aim bonus afterwards.\n# Accurate + Inaccurate on the same weapon is a data conflict \u2014 see the\n# mutual-exclusion check in lib/rules/quality-conflicts.mjs, which surfaces it.\nquality "Inaccurate" {\n  meta { page 147 }\n  on MODIFIERS\n  priority 100\n  when has_quality("Inaccurate")\n  then cancel modifier "aim"\n}\n\n# --- hit count ---------------------------------------------------------------\nquality "Storm" {\n  meta { page 149 }\n  on HIT_COUNT_MULT\n  priority 10\n  when has_quality("Storm")\n  then multiply_hits 2\n}\n\nquality "Twin-Linked" {\n  meta { page 150 }\n  on HIT_COUNT_BONUS\n  priority 10\n  when has_quality("Twin-Linked") and dos > 1\n  then set extra_hits += 1\n}\n\n# --- penetration -------------------------------------------------------------\n# `set pen += pen` adds the base penetration again under the rule-named slot\n# ("razor sharp" / "melta"), doubling effective penetration.\n# Razor Sharp (DH2 core p.150): at 3+ DoS, double penetration \u2014 any attack\n# (melee OR ranged), so there is no is_melee gate.\nquality "Razor Sharp" {\n  meta { page 148 }\n  on PENETRATION\n  priority 10\n  when dos > 2 and has_quality("Razor Sharp")\n  then set pen += pen\n}\n\nquality "Melta" {\n  meta { page 148 }\n  on PENETRATION\n  priority 20\n  when is_ranged and has_quality("Melta") and (range == "Short Range" or range == "Point Blank")\n  then set pen += pen\n}\n\n# Lance (DH2 core p.147): variable penetration scaling with accuracy. Increase\n# penetration by the weapon\'s BASE value once per degree of success, e.g. base\n# pen 5 at 3 DoS adds 3\xD75=15 \u2192 total 20. `pen` reads the base penetration and\n# `dos` the to-hit degrees (both live on the context at PENETRATION).\nquality "Lance" {\n  meta { page 147 }\n  on PENETRATION\n  priority 15\n  when has_quality("Lance") and dos > 0\n  then set pen += pen * dos\n}\n\n# --- malfunctions (ranged) ---------------------------------------------------\n# Overheats on 92+; Best-craftsmanship weapons never overheat (p.149). An Overheats\n# weapon OVERRIDES the baseline Jam mechanic \u2014 it overheats instead of jamming, so\n# the first branch suppresses "Jam" (priority 10, before the Jam mechanic at 50)\n# whenever the weapon has Overheats; the second branch emits the overheat on 92+.\nquality "Overheats" {\n  meta { page 148 }\n  on POST_ROLL\n  priority 10\n  when is_ranged and has_quality("Overheats")\n    then suppress "Jam"\n  when is_ranged and roll > 91 and has_quality("Overheats") and craftsmanship != "Best"\n    then emit "Overheats", "The weapon overheats forcing it to be dropped on the ground!"\n}\n\n# Flexible (DH2 core p.145): linked/non-rigid weapons (whips, flails) deny defensive\n# counters \u2014 an attack from a Flexible weapon CANNOT be Parried (the engine refuses a\n# Parry reaction against it and notes it). A Flexible weapon can still itself Parry.\nquality "Flexible" {\n  meta { page 145 }\n  on POST_ROLL\n  when has_quality("Flexible")\n  then flag no_parry\n}\n\n# Graviton (DH2 core p.146): on a hit, inflicts additional damage equal to the\n# target\'s Armour points on the struck location (effectively negating armour). The\n# vehicle interaction (facing armour + always rolling Motive Systems Critical\n# Effects) is deferred \u2014 see POTENTIAL_FEATURES.md.\nquality "Graviton" {\n  meta { page 146 }\n  on DAMAGE_MODS\n  when has_quality("Graviton")\n  then add modifier "graviton" = target.armour\n}\n\n# Jam is a base weapon MECHANIC (see mechanics.dsl), not a quality. These two\n# qualities adjust the jam threshold (default 96 \u2192 jams on 97+):\n#   Reliable \u2192 jams only on 100; Unreliable \u2192 jams on 91+.\nquality "Reliable" {\n  meta { page 148 }\n  on POST_ROLL\n  priority 10\n  when is_ranged and has_quality("Reliable")\n  then set jam_threshold = 99\n}\n\nquality "Unreliable" {\n  meta { page 150 }\n  on POST_ROLL\n  priority 10\n  when is_ranged and has_quality("Unreliable")\n  then set jam_threshold = 90\n}\n\n# --- Scatter (DH2 core p.148) \u2014 the weapon QUALITY (distinct from the scatter\n# game mechanic / Scatter Diagram used by Blast on a miss). Spreading shot: deadly\n# up close, weak at range. Point Blank: +10 to hit and +3 damage; Short Range:\n# +10 to hit; any longer range (Normal/Long/Extreme): \u22123 damage.\nquality "Scatter" {\n  meta { page 148 }\n  on MODIFIERS\n  priority 50\n  when has_quality("Scatter") and (range == "Point Blank" or range == "Short Range")\n  then add modifier "scatter (close)" = 10\n}\nquality "Scatter" {\n  meta { page 148 }\n  on DAMAGE_MODS\n  priority 50\n  when has_quality("Scatter") and range == "Point Blank"\n    then add modifier "scatter" = 3\n  when has_quality("Scatter") and (range == "Normal Range" or range == "Long Range" or range == "Extreme Range")\n    then add modifier "scatter" = -3\n}\n\n# --- Force (DH2 core p.145) \u2014 the STATIC half ---------------------------------\n# In a psyker\'s hands (psy_rating > 0) a Force weapon deals +psy-rating damage,\n# gains +psy-rating penetration, and its damage type becomes Energy. The Focus\n# Power rider (+1d10 per DoS ignoring Armour and Toughness, Opposed Willpower)\n# needs the psychic subsystem \u2014 Phase 6. Force weapons are immune to Power Field\n# (already checked by that rule).\nquality "Force" {\n  meta { page 145 }\n  on DAMAGE_POOL\n  priority 0\n  when has_quality("Force") and is_psyker\n  then set damage_type = "Energy"\n}\nquality "Force" {\n  meta { page 145 }\n  on DAMAGE_MODS\n  when has_quality("Force") and is_psyker\n  then add modifier "force (psy rating)" = psy_rating\n}\nquality "Force" {\n  meta { page 145 }\n  on PENETRATION\n  when has_quality("Force") and is_psyker\n  then set pen += psy_rating\n}\n\n# --- Indirect (X) (DH2 core p.147) --------------------------------------------\n# Fired in a high arc without line of sight: \u221210 to the attack and a Full Action\n# (surfaced as a note \u2014 the tool does not hard-block action economy). EVERY HIT\n# scatters \u2014 it strikes the ground 1d10 \u2212 BS-bonus metres (min 0) from the\n# intended target, direction from the Scatter Diagram (declare scatter_hit).\n# On a miss the shot scatters X\xD71d10 metres (approximation of Xd10 \u2014 noted).\nquality "Indirect" {\n  meta { page 147 }\n  on MODIFIERS\n  when has_quality("Indirect")\n  then add modifier "indirect" = -10\n}\nquality "Indirect" {\n  meta { page 147 }\n  on POST_ROLL\n  when has_quality("Indirect")\n  then emit "Indirect", "fired without line of sight \u2014 requires a Full Action; the GM may add penalties for poor target awareness (p.147)"\n}\nquality "Indirect" {\n  meta { page 147 }\n  on ON_HIT\n  when has_quality("Indirect")\n  then declare scatter_hit 1d10 - bs_bonus\n}\nquality "Indirect" {\n  meta { page 147 }\n  on ON_MISS\n  priority 5\n  when is_ranged and has_quality("Indirect") and not success and roll <= jam_threshold\n  then set scatter = quality_level("Indirect", 1) * 1d10; roll_on "Scatter Diagram"\n}\n\n# --- Smoke (X) (DH2 core p.149) -------------------------------------------------\n# No damage: a hit creates a smokescreen with an X-metre radius at the impact\n# point, lasting 1d10+10 rounds. Like Blast, a Smoke weapon SCATTERS on a miss \u2014\n# the screen still forms at the scatter point, but only Blast also detonates its\n# damage there (the two compose: a Smoke+Blast weapon scatters once, detonates\n# via Blast\'s rule, and smokes via this one).\nquality "Smoke" {\n  meta { page 149 }\n  on ON_HIT\n  when has_quality("Smoke")\n  then declare smoke quality_level("Smoke", 1) duration 1d10 + 10\n}\nquality "Smoke" {\n  meta { page 149 }\n  on ON_MISS\n  priority 1\n  when is_ranged and has_quality("Smoke") and not success and roll <= jam_threshold and not has_quality("Blast")\n    then set scatter = 1d5; roll_on "Scatter Diagram"; declare smoke quality_level("Smoke", 1) duration 1d10 + 10\n  when is_ranged and has_quality("Smoke") and not success and roll <= jam_threshold and has_quality("Blast")\n    then declare smoke quality_level("Smoke", 1) duration 1d10 + 10\n}\n\n# --- Spray (DH2 core p.149) ------------------------------------------------------\n# The no-attack-roll cone: the ENGINE skips the BS test entirely for a Spray\n# weapon (auto-hit, always the Body, Called Shots impossible \u2014 see runToHit) and\n# this rule gives the struck target its Challenging (+0) Agility test; a PASSED\n# test AVOIDS the hit (avoids_hit). Untrained-wielder bonuses (+20/+30) are GM\n# adjustments via the test note. A natural 9 on any damage die jams the weapon\n# (engine \u2014 surfaced as a Jam effect). Cone multi-targeting is out of scope\n# (single representative target).\nquality "Spray" {\n  meta { page 149 }\n  on ON_HIT\n  when has_quality("Spray")\n  then require_test "Agility" 0 "struck by the spray" avoids_hit\n}\n\n# (Maximal \u2014 the high-power firing mode \u2014 moved to configurations.dsl, the\n#  Configurations category.)\n\n# --- on-hit target effects (DH2 core p.150) ---------------------------------\n# Concussive (X): the target makes a Toughness test at -10*X; on a fail it is\n# Stunned (1 round per DoF). If damage dealt exceeds the target\'s SB, Prone.\nquality "Concussive" {\n  meta { page 145 }\n  on ON_HIT\n  when has_quality("Concussive")\n    then require_test "Toughness" (-10 * quality_level("Concussive", 0)) "Stunned for 1 round per degree of failure"\n  when has_quality("Concussive") and damage_dealt > target.sb\n    then apply_status "Prone", "damage dealt exceeds the target\'s Strength Bonus"\n}\n\n# Crippling (X): if the target takes at least one wound, it is Crippled for the\n# encounter. This is automatic on a wound \u2014 there is no defender test to resist\n# it (DH2 RAW). The status carries a severity value of X \u2014 the Rending damage the\n# Crippled target suffers to that location each time it takes more than a Half\n# Action (default 1 if the quality has no rating).\nquality "Crippling" {\n  meta { page 145 }\n  on ON_HIT\n  when has_quality("Crippling") and wounds > 0\n  then apply_status "Crippled" value quality_level("Crippling", 1) location location, "the hit inflicted at least one wound (automatic, no test)"\n}\n\n# Corrosive (DH2 core p.145): the caustic hit corrodes the struck location\'s\n# armour by 1d10 Armour Points (permanent until repaired, cumulative across\n# hits). Any amount beyond the current AP \u2014 or the whole amount if the target is\n# unarmoured there \u2014 is dealt to the target as wounds, ignoring Toughness. The\n# engine resolves the AP loss and overflow (see resolveCorrosion); the report\n# shows the new AP so it can be carried to the next encounter.\nquality "Corrosive" {\n  meta { page 145 }\n  on ON_HIT\n  when has_quality("Corrosive")\n  then corrode 1d10\n}\n\n# Haywire (X) (DH2 core p.146): on a hit, roll 1d10 on the Haywire Field Effects\n# table to determine the strength of the disruptive field.\nquality "Haywire" {\n  meta { page 147 }\n  on ON_HIT\n  when has_quality("Haywire")\n  then roll_on "Haywire Field Effects" area quality_level("Haywire", 1)\n}\n\n# Hallucinogenic (X) (DH2 core p.145): the target makes a Toughness test at -10*X;\n# on a failure it suffers a delusion \u2014 roll 1d10 on the Hallucinogenic Effects\n# table (some results impose conditions on the target).\nquality "Hallucinogenic" {\n  meta { page 146 }\n  on ON_HIT\n  when has_quality("Hallucinogenic")\n  then require_test "Toughness" (-10 * quality_level("Hallucinogenic", 1)) "delusion (roll on Hallucinogenic Effects)" => roll_on "Hallucinogenic Effects"\n}\n\n# Recharge (DH2 core p.146): the weapon must spend a turn recharging before it can\n# fire again. No turn loop in this single-attack tool, so it is surfaced as a note;\n# it is also added dynamically by firing on Maximal (see configurations.dsl).\nquality "Recharge" {\n  meta { page 148 }\n  on POST_ROLL\n  when has_quality("Recharge")\n  then emit "Recharge", "must spend a turn recharging before it can fire again"\n}\n\n# Felling (X) (DH2 core p.145): when calculating damage, reduce the target\'s\n# Unnatural Toughness BONUS by X \u2014 only Unnatural Toughness, never the base\n# Toughness Bonus, and only for this damage calculation. Runs at PENETRATION (the\n# defence-reduction seam) so the soak step applies the reduced Unnatural Toughness.\nquality "Felling" {\n  meta { page 145 }\n  on PENETRATION\n  when has_quality("Felling")\n  then set unnatural_toughness_reduction += quality_level("Felling", 1)\n}\n\n# Flame (DH2 core p.145): whenever a target is struck by a Flame attack (even if it\n# suffers no damage), it must make an Agility test or be set On Fire (p.243).\n# Modelled as a per-hit Agility test that applies the On Fire condition on failure.\n# (RAW Flame is an area attack that doesn\'t use BS \u2014 that targeting is out of scope;\n# the test and its effect are modelled.)\nquality "Flame" {\n  meta { page 145 }\n  on ON_HIT\n  when has_quality("Flame")\n  then require_test "Agility" 0 "set on fire (gains the On Fire condition)" => apply_status "On Fire" duration "until extinguished"\n}\n\n# Shocking (DH2 core p.148): a target that takes at least 1 wound (after Armour\n# and Toughness) must pass a Challenging (+0) Toughness test or suffer 1 level of\n# Fatigue and be Stunned for rounds equal to half its DoF (rounding up). Modelled\n# as a Toughness test gated on wounds > 0; the Stunned condition lands on a fail\n# (the Fatigue level is descriptive \u2014 no fatigue track in this single-attack tool).\nquality "Shocking" {\n  meta { page 149 }\n  on ON_HIT\n  when has_quality("Shocking") and wounds > 0\n  then require_test "Toughness" 0 "1 level of Fatigue and Stunned for rounds equal to half the degrees of failure" => apply_status "Stunned"\n}\n\n# Snare (X) (DH2 core p.148): on a hit, the target makes an Agility test at \u221210\xD7X\n# or is Immobilised (and counts as Helpless until it escapes \u2014 a Full Action\n# Challenging Strength/Agility test at \u221210\xD7X). The Immobilised condition lands on\n# a failed Agility test; escaping is descriptive (no turn loop here).\nquality "Snare" {\n  meta { page 149 }\n  on ON_HIT\n  when has_quality("Snare")\n  then require_test "Agility" (-10 * quality_level("Snare", 0)) "Immobilised (Helpless until it escapes)" => apply_status "Immobilised"\n}\n\n# Toxic (X) (DH2 core p.150): a target that suffers damage (after Armour and\n# Toughness) from a Toxic weapon is poisoned \u2014 it gains the Toxified condition,\n# which (at the end of each of its turns it took damage that round) forces a\n# Toughness test at \u221210\xD7X or 1d10 extra damage. The recurring test needs a turn\n# loop this tool lacks, so it is carried as the Toxified condition (value X) and\n# documented there (conditions.dsl); here we just inflict it on a wounding hit.\nquality "Toxic" {\n  meta { page 150 }\n  on ON_HIT\n  when has_quality("Toxic") and wounds > 0\n  then apply_status "Toxified" value quality_level("Toxic", 0), "took damage from a Toxic weapon (end-of-turn Toughness test or 1d10 additional damage)"\n}\n\n# Sanctified (DH2 core p.148): the weapon is blessed \u2014 its damage counts as Holy,\n# which has unique effects against denizens of the Warp. The concrete interaction\n# in this engine: a Daemonic creature\'s Toughness-bonus increase (its Unnatural\n# Toughness) "is negated by damage inflicted from \u2026 holy attacks" (p.135), so vs a\n# Daemonic target Sanctified strips the target\'s Unnatural Toughness for this hit\n# (reusing Felling\'s reduction). The Holy damage type is surfaced on the result.\n# (Daemonic / From Beyond traits themselves are planned \u2014 see POTENTIAL_FEATURES.md.)\nquality "Sanctified" {\n  meta { page 148 }\n  on DAMAGE_POOL\n  priority 0\n  when has_quality("Sanctified")\n  then set damage_type = "Holy"\n}\nquality "Sanctified" {\n  meta { page 148 }\n  on PENETRATION\n  priority 30\n  when has_quality("Sanctified") and target.has_trait("Daemonic")\n  then set unnatural_toughness_reduction += target.unnatural_toughness\n}\n\n# --- defensive / parry qualities (DH2 core p.150) ---------------------------\n# Balanced grants +10 to Weapon Skill tests made to Parry (only once even with\n# two Balanced weapons \u2014 it is keyed by the modifier name, so it can\'t stack).\nquality "Balanced" {\n  meta { page 145 }\n  on PARRY\n  when has_quality("Balanced")\n  then add modifier "balanced" = 10\n}\n\n# Defensive (e.g. a shield): +15 to Parry, but -10 to attacks made with it.\nquality "Defensive" {\n  meta { page 145 }\n  on PARRY\n  when has_quality("Defensive")\n  then add modifier "defensive" = 15\n}\nquality "Defensive" {\n  meta { page 145 }\n  on MODIFIERS\n  when has_quality("Defensive") and is_attack\n  then add modifier "defensive" = -10\n}\n\n# Unbalanced (DH2 core p.150): cumbersome offensively-strong weapons. \u221210 to Parry\n# tests, and they cannot be used to make Lightning Attack actions (surfaced as a\n# note \u2014 the tool does not hard-block action choice).\nquality "Unbalanced" {\n  meta { page 150 }\n  on PARRY\n  when has_quality("Unbalanced")\n  then add modifier "unbalanced" = -10\n}\nquality "Unbalanced" {\n  meta { page 150 }\n  on POST_ROLL\n  when has_quality("Unbalanced") and is_action("Lightning Attack")\n  then emit "Unbalanced", "cannot be used to make Lightning Attack actions"\n}\n\n# Unwieldy (DH2 core p.150): huge, top-heavy weapons. They CANNOT be used to Parry\n# (the parry flow refuses the reaction \u2014 see resolveParry) and cannot make\n# Lightning Attack actions.\nquality "Unwieldy" {\n  meta { page 150 }\n  on PARRY\n  when has_quality("Unwieldy")\n  then flag cannot_parry\n}\nquality "Unwieldy" {\n  meta { page 150 }\n  on POST_ROLL\n  when has_quality("Unwieldy") and is_action("Lightning Attack")\n  then emit "Unwieldy", "cannot be used to make Lightning Attack actions"\n}\n\n# Power Field (DH2 core p.148): a disruptive energy field. When this weapon\n# SUCCESSFULLY Parries an attack made with a weapon that lacks Power Field, roll\n# 1d100 on Power Field Destruction; on 26+ the attacker\'s weapon is destroyed.\n# Weapons with the Force or Warp Weapon quality, and Natural Weapons, are immune.\n# Runs at POST_PARRY (success known); `opposing_has_quality` reads the parried\n# (attacking) weapon, `opposing_present` guards the bare /api/parry test.\nquality "Power Field" {\n  meta { page 148 }\n  on POST_PARRY\n  when has_quality("Power Field") and success and opposing_weapon.present\n    and not opposing_weapon.has_quality("Power Field") and not opposing_weapon.has_quality("Force")\n    and not opposing_weapon.has_quality("Warp Weapon") and not opposing_weapon.has_quality("Natural Weapon")\n  then roll_on "Power Field Destruction"\n}\n\n# --- Blast (X) scatter on a miss (DH2 core p.150 / scatter p.230) ------------\n# A Blast weapon scatters when the firer misses. The scatter distance defaults\n# to 1d5 metres (p.230); the engine rolls the 1d10 direction on the Scatter\n# Diagram. This runs at priority 0 so the 1d5 base is established BEFORE any\n# other rules \u2014 which may increase or decrease it via `set scatter += \u2026`\n# (modifiers accumulate separately and are summed onto the base at the end).\n#\n# `detonate` makes the weapon still resolve its damage at the scatter point even\n# though the shot missed \u2014 a blast goes off wherever it lands and may catch other\n# targets in the area. The `roll <= jam_threshold` gate means a *jam* (which also\n# fails the to-hit) does NOT detonate: a jammed weapon never fired.\nquality "Blast" {\n  meta { page 145 }\n  on ON_MISS\n  priority 0\n  when is_ranged and has_quality("Blast") and not success and roll <= jam_threshold\n  then set scatter = 1d5; flag detonate; roll_on "Scatter Diagram"\n}\n\n# --- Force \u2014 the Focus Power rider (DH2 core p.145; Phase 6) --------------------\n# "\u2026whenever a psyker damages an opponent, he may take a Focus Power action\n# (Opposed with Willpower) as a Half Action. If he wins the test, then for every\n# degree of success, the Force weapon\'s wielder deals an additional 1d10 Energy\n# damage, ignoring Armour and Toughness bonus. Psykers always use their base psy\n# rating when determining psychic strength for this test, and cannot generate\n# Psychic Phenomena on this test." Roll it as the power "Force Weapon" on\n# /api/power with { opposed: true, noPhenomena: true } at the base rating; the\n# engine rolls the rider dice declared here after the opposed test.\nquality "Force (Focus Power rider)" {\n  meta { page 145 }\n  on power.EFFECT\n  when is_power("Force Weapon") and success and opposed_won\n  then set rider_dice += dos; set damage_type = "Energy"; emit "Force", "opposed Willpower won: +1d10 Energy damage per degree of success, ignoring Armour and Toughness bonus"\n}\n', "talents.dsl": `dsl 3
package "dh2.core.talents" {
  system "dh2"
  source "Dark Heresy 2e Core Rulebook"
}

# DH2 TALENTS (XP-bought abilities) that gate on combat state \u2014 authored in the DSL.
# This file holds talents ONLY (kind \`talent\`, gated on has_talent(...)); innate
# DH2.0 traits live separately in traits.dsl (kind \`trait\`, has_trait(...)). The two
# are distinct categories in the rule taxonomy and the UI.
#
# Talent rules are always present in the registry but only fire when the
# character actually HAS the talent (has_talent(...)) AND the situation is
# right (the activation predicate). This is the activation/effect split that
# lets e.g. Ambidextrous check "am I dual-wielding?" before touching a penalty.
#
# Priorities: penalty injectors at 10, cancellers/reducers at 100 (so they run
# after the penalties they modify are in place).

# (The base off-hand -20 circumstance moved to circumstances.dsl.)

# --- Two-Weapon Wielder ------------------------------------------------------
# Lets a character attack with two weapons; each attack suffers -20.
talent "Two-Weapon Wielder" {
  on MODIFIERS
  priority 10
  when has_talent("Two-Weapon Wielder") and dual_wielding
  then add modifier "two_weapon" = -20
}

# --- Ambidextrous (tier 1) ---------------------------------------------------
# Two branches, each with its own activation:
#  - firing a single off-hand weapon: negate the off-hand penalty;
#  - combined with Two-Weapon Wielder while dual-wielding: reduce the
#    two-weapon penalty -20 -> -10.
talent "Ambidextrous" tier 1 {
  on MODIFIERS
  priority 100
  when has_talent("Ambidextrous") and firing_offhand and not dual_wielding
    then cancel modifier "off_hand"
  when has_talent("Ambidextrous") and has_talent("Two-Weapon Wielder") and dual_wielding
    then set modifier "two_weapon" = -10
}

# --- Two-Weapon Master (tier 3, DH2 core p.132) --------------------------------
# "When armed with two single-handed weapons \u2026 he ignores the \u201320 penalty for
# Two-Weapon Fighting." Priority 110: after Two-Weapon Wielder injects the -20
# (10) and after Ambidextrous halves it (100), the master removes what is left.
talent "Two-Weapon Master" tier 3 {
  meta { page 132 }
  on MODIFIERS
  priority 110
  when has_talent("Two-Weapon Master") and dual_wielding
  then cancel modifier "two_weapon"
}

# --- Marksman (tier 2, DH2 core p.130) ------------------------------------------
# "\u2026suffers no penalties for making Ballistic Skill tests at Long or Extreme
# range." The engine injects the band penalty as the "range" modifier
# (combat-actions.mjs RANGE_BANDS: Long -10, Extreme -30); Marksman cancels it.
# Bonuses (Point Blank/Short) are untouched \u2014 only the PENALTY bands gate here.
talent "Marksman" tier 2 {
  meta { page 130 }
  on MODIFIERS
  priority 100
  when has_talent("Marksman") and is_ranged and (range == "Long Range" or range == "Extreme Range")
  then cancel modifier "range"
}

# --- Precision Killer (tier 2, DH2 core p.130) -----------------------------------
# "When making a Called Shot \u2026 he does not suffer the usual \u201320 penalty." The
# Called Shot action's -20 IS the action modifier ("attack"), so cancelling it
# yields the RAW net 0. Specialised entries ("Precision Killer (Ranged)"/
# "(Melee)") gate on the matching attack type; a bare "Precision Killer" entry
# (specialisation not recorded) applies to both.
talent "Precision Killer" tier 2 {
  meta { page 130 }
  on MODIFIERS
  priority 100
  when has_talent("Precision Killer (Ranged)") and is_ranged and action == "Called Shot"
    then cancel modifier "attack"
  when has_talent("Precision Killer (Melee)") and is_melee and action == "Called Shot"
    then cancel modifier "attack"
  when has_talent("Precision Killer") and not has_talent("Precision Killer (") and action == "Called Shot"
    then cancel modifier "attack"
}

# --- Mighty Shot (tier 3, DH2 core p.130) ----------------------------------------
# "He adds half his Ballistic Skill bonus (rounded up) to damage he inflicts
# with ranged weapons." half() rounds up (DH2 p.18 default).
talent "Mighty Shot" tier 3 {
  meta { page 130 }
  on DAMAGE_MODS
  when has_talent("Mighty Shot") and is_ranged
  then add modifier "mighty shot" = half(bs_bonus)
}

# --- Crushing Blow (tier 3, DH2 core p.125) --------------------------------------
# "He adds half his Weapon Skill bonus (rounding up) to damage he inflicts with
# melee attacks."
talent "Crushing Blow" tier 3 {
  meta { page 125 }
  on DAMAGE_MODS
  when has_talent("Crushing Blow") and is_melee
  then add modifier "crushing blow" = half(ws_bonus)
}

# --- Hatred (DH2 core p.128) ------------------------------------------------------
# "When fighting opponents of that group in close combat, the Acolyte gains a
# +10 bonus to all Weapon Skill tests made against them", plus a Willpower test
# to retreat/surrender. The hated group is parametric (Hatred (Mutants), \u2026) and
# the engine cannot know who the current foe is \u2014 flag the engagement with the
# "Hated Foe" circumstance when the target belongs to the hated group.
talent "Hatred" {
  meta { page 128 }
  on MODIFIERS
  when has_talent("Hatred") and is_melee and has_circumstance("Hated Foe")
    then add modifier "hatred" = 10
  when has_talent("Hatred") and is_melee and has_circumstance("Hated Foe")
    then emit "Hatred", "must pass a Challenging (+0) Willpower test to retreat or surrender against the hated foe"
}

# --- Iron Jaw (tier 1, DH2 core p.128) --------------------------------------------
# "Whenever this character becomes Stunned, he may make a Challenging (+0)
# Toughness test as a Free Action to ignore the effects." Modelled as upkeep
# policy: at the start of his turn a Stunned character with the talent rolls
# the test (against the encounter-stored Toughness); a pass means the GM clears
# the condition.
talent "Iron Jaw" tier 1 {
  meta { page 128 }
  on upkeep.TURN_START
  when has_talent("Iron Jaw") and has_condition("Stunned")
  then require_test "Toughness" 0 "remains Stunned (Iron Jaw: a pass shakes off the condition \u2014 Free Action)"
}

# --- Die Hard (tier 1, DH2 core p.125) --------------------------------------------
# "When this character would suffer a level of Fatigue due to the Blood Loss
# condition, he makes a Challenging (+0) Willpower test; if he succeeds, he does
# not suffer a level of Fatigue." Runtime override of the base Blood Loss upkeep
# rule (conditions.dsl): suppress the automatic Fatigue note and roll the
# Willpower test instead (priority 10, before Blood Loss at 50).
talent "Die Hard" tier 1 {
  meta { page 125 }
  on upkeep.TURN_START
  priority 10
  when has_talent("Die Hard") and has_condition("Blood Loss")
    then suppress "Blood Loss"
  when has_talent("Die Hard") and has_condition("Blood Loss")
    then require_test "Willpower" 0 "suffers 1 level of Fatigue (Blood Loss)"
}

# ============================ wavelet 1 (2026-07) ==============================
# The first DSL-content sweep from the talent triage: roster-held, DSL-now
# talents, verified against the core/supplement PDF text. GM-flagged
# circumstances ("Hated Foe" pattern) gate the situational ones.

# --- Resistance (X) (tier 1, DH2 core p.131) -----------------------------------
# "Each time he selects this talent, choose one area of resistance. He gains a
# +10 bonus when making tests to resist effects of this type." One branch per
# RAW specialisation (Cold, Fear, Heat, Poisons, Psychic Powers, Radiation,
# Vacuum); the resist test's tag is the specialisation name (is_test is
# spelling-blind). "Other" specialisations are GM territory.
talent "Resistance" tier 1 {
  meta { page 131 }
  on test.MODIFIERS
  when has_talent("Resistance (Cold)")           and is_test("Cold")           then add modifier "resistance" = 10
  when has_talent("Resistance (Fear)")           and is_test("Fear")           then add modifier "resistance" = 10
  when has_talent("Resistance (Heat)")           and is_test("Heat")           then add modifier "resistance" = 10
  when has_talent("Resistance (Poisons)")        and is_test("Poisons")        then add modifier "resistance" = 10
  when has_talent("Resistance (Psychic Powers)") and is_test("Psychic Powers") then add modifier "resistance" = 10
  when has_talent("Resistance (Radiation)")      and is_test("Radiation")      then add modifier "resistance" = 10
  when has_talent("Resistance (Vacuum)")         and is_test("Vacuum")         then add modifier "resistance" = 10
}

# --- Jaded (tier 1, DH2 core p.128) ---------------------------------------------
# "Mundane events, from death's horrific visage to xenos abominations, do not
# force him to gain Insanity points or make Fear tests. Daemons, Warp
# manifestations, and other unnatural effects still affect him normally."
# The GM flags the "Supernatural" circumstance when the Fear source is
# unnatural \u2014 unflagged Fear tests are mundane and Jaded voids them (advisory).
talent "Jaded" tier 1 {
  meta { page 128 }
  on test.MODIFIERS
  priority 100
  when has_talent("Jaded") and is_test("Fear") and not has_circumstance("Supernatural")
  then emit "Jaded", "mundane horrors force no Fear test and no Insanity gain \u2014 daemons, Warp manifestations, and other unnatural threats still apply (flag the Supernatural circumstance)"
}

# --- Target Selection (tier 3, DH2 core p.132) ----------------------------------
# "He can shoot into melee with no penalty. If he also makes an Aim action
# beforehand, he prevents any chance of hitting friendly targets as well."
# Cancels the -20 injected by the "Firing into Melee" circumstance
# (circumstances.dsl, p.229) at priority 100.
talent "Target Selection" tier 3 {
  meta { page 132 }
  on MODIFIERS
  priority 100
  when has_talent("Target Selection") and is_ranged and has_circumstance("Firing into Melee")
    then cancel modifier "firing_into_melee"
  when has_talent("Target Selection") and is_ranged and has_circumstance("Firing into Melee") and (half_aim or full_aim)
    then emit "Target Selection", "aimed beforehand \u2014 no chance of hitting friendly targets in the melee"
}

# --- Peer (X) (tier 1, DH2 core p.130) ------------------------------------------
# "He gains a +10 bonus to all Fellowship and Influence tests when interacting
# with this chosen group." The group is parametric (Peer (Government), \u2026) and
# the engine cannot know who the interaction is with \u2014 the GM flags the
# "Peer Group" circumstance (Hatred's "Hated Foe" pattern). Fellowship-based
# skill tags per the core skill table: Charm, Command, Deceive, Inquiry; plus
# bare Fellowship and Influence tests. Stacked awards (Peer (X) \u2192 +10\xD7X,
# p.130) are a GM-side adjustment.
talent "Peer" tier 1 {
  meta { page 130 }
  on test.MODIFIERS
  when has_talent("Peer") and has_circumstance("Peer Group")
    and (is_test("Charm") or is_test("Command") or is_test("Deceive") or is_test("Inquiry") or is_test("Fellowship") or is_test("Influence"))
  then add modifier "peer" = 10
}

# --- Double Tap (tier 2, DH2 core p.125) ----------------------------------------
# "When making a second ranged attack action in the same turn against the same
# target, he gains a +20 bonus to the attack test if his first attack scored
# one or more successful hits." The engine has no attack history \u2014 the GM
# flags the "Follow-Up Shot" circumstance when the RAW conditions hold.
talent "Double Tap" tier 2 {
  meta { page 125 }
  on MODIFIERS
  when has_talent("Double Tap") and is_ranged and has_circumstance("Follow-Up Shot")
  then add modifier "double tap" = 20
}

# --- Counter Attack (tier 2, DH2 core p.125) ------------------------------------
# "Once per turn, after successfully Parrying an opponent's attack, this
# character may immediately make a Standard Attack action as a Free Action
# against that opponent using the weapon with which he Parried. The character
# suffers a -20 penalty on the Weapon Skill test for this attack." Advisory at
# POST_PARRY (success known); the follow-up attack is rolled by the player.
talent "Counter Attack" tier 2 {
  meta { page 125 }
  on POST_PARRY
  when has_talent("Counter Attack") and success
  then emit "Counter Attack", "may immediately make one Standard Attack as a Free Action against the parried opponent with this weapon, at -20 Weapon Skill (once per turn)"
}

# --- Mounted Warrior (tier 1, Enemies Within p.58) ------------------------------
# "He then reduces any penalty for making corresponding attacks (Melee or
# Ranged) from a moving vehicle or mount by 10 for each time the talent has
# been purchased in that specialisation." The GM applies the situational
# vehicle/mount penalty and flags the "Mounted" circumstance; this rule offsets
# 10 of it (one purchase \u2014 stacked purchases and the cap at the actual penalty
# are GM-side). Specialised entries gate on attack type; a bare entry
# (specialisation not recorded) applies to both \u2014 Precision Killer pattern.
talent "Mounted Warrior" tier 1 {
  meta { page 58 source "Dark Heresy 2e Enemies Within" }
  on MODIFIERS
  priority 100
  when has_talent("Mounted Warrior (Ranged)") and is_ranged and has_circumstance("Mounted")
    then add modifier "mounted warrior" = 10
  when has_talent("Mounted Warrior (Melee)") and is_melee and has_circumstance("Mounted")
    then add modifier "mounted warrior" = 10
  when has_talent("Mounted Warrior") and not has_talent("Mounted Warrior (") and has_circumstance("Mounted")
    then add modifier "mounted warrior" = 10
}

# --- Eye of Vengeance (tier 3, DH2 core p.127) ----------------------------------
# "Before making a ranged Standard Attack action, he can spend a Fate point.
# If he does so, he adds the number of degrees of success scored on the attack
# test to both his damage and penetration for the hit." The Fate spend is the
# "Eye of Vengeance" configuration toggle (honor system until Fate tracking
# lands); three blocks \u2014 advisory at POST_ROLL, +DoS at DAMAGE_MODS, +DoS at
# PENETRATION.
talent "Eye of Vengeance" tier 3 {
  meta { page 127 }
  on POST_ROLL
  when has_talent("Eye of Vengeance") and configuration("Eye of Vengeance") and is_ranged and action == "Standard Attack" and success
  then emit "Eye of Vengeance", "Fate point spent \u2014 the attack's degrees of success are added to damage and penetration for the hit"
}
talent "Eye of Vengeance" tier 3 {
  meta { page 127 }
  on DAMAGE_MODS
  when has_talent("Eye of Vengeance") and configuration("Eye of Vengeance") and is_ranged and action == "Standard Attack"
  then add modifier "eye of vengeance" = dos
}
talent "Eye of Vengeance" tier 3 {
  meta { page 127 }
  on PENETRATION
  when has_talent("Eye of Vengeance") and configuration("Eye of Vengeance") and is_ranged and action == "Standard Attack" and success
  then set pen += dos
}

# --- Grenadier (tier 1, Enemies Without p.62) -----------------------------------
# "When the character misses with a thrown weapon or weapon with the Blast
# quality, he may reduce the distance it scatters by a number of metres up to
# half his BS bonus." Runs after Blast establishes the 1d5 base (priority 0);
# the full reduction is applied ("up to" \u2014 reducing less is never better; the
# engine floors the final distance at 0). Thrown weapons without Blast have no
# scatter model yet, so this rides the Blast scatter only.
talent "Grenadier" tier 1 {
  meta { page 62 source "Dark Heresy 2e Enemies Without" }
  on ON_MISS
  priority 10
  when has_talent("Grenadier") and is_ranged and has_quality("Blast") and not success and roll <= jam_threshold
  then set scatter += 0 - half(bs_bonus)
}

# --- Push the Limit (tier 3, Enemies Without p.63) -------------------------------
# "Once per round, the character may add +20 to an Operate test (or Survival
# test in the case of living steeds); however, if he fails the test by 4 or
# more degrees of failure, immediately roll 1d5 on Table 7-32: Motive Systems
# Critical Hit Effects \u2026 If he is riding a living mount, roll 1d5 on Table
# 7-18: Impact Critical Effects - Leg". Activation is the "Push the Limit"
# condition (a per-roll player declaration, like Half/Full Aim \u2014 the test
# pipeline has no configuration channel); once-per-round is honor-system.
talent "Push the Limit" tier 3 {
  meta { page 63 source "Dark Heresy 2e Enemies Without" }
  on test.MODIFIERS
  when has_talent("Push the Limit") and has_condition("Push the Limit") and (is_test("Operate") or is_test("Survival"))
  then add modifier "push the limit" = 20
}
talent "Push the Limit" tier 3 {
  meta { page 63 source "Dark Heresy 2e Enemies Without" }
  on test.POST_ROLL
  when has_talent("Push the Limit") and has_condition("Push the Limit") and (is_test("Operate") or is_test("Survival")) and dof >= 4
  then emit "Push the Limit", "failed by 4+ degrees \u2014 roll 1d5 on Motive Systems Critical Hit Effects (vehicle) or Impact Critical Effects - Leg (living mount)"
}

# --- Superior Chirurgeon (tier 3, DH2 core p.131) -------------------------------
# "He gains a +20 bonus on all Medicae skill tests. When providing first aid,
# he ignores the penalties for Heavily Damaged patients and only suffers a -10
# penalty for those suffering Critical damage." The first-aid penalty relief is
# advisory (those penalties are GM-applied inputs).
talent "Superior Chirurgeon" tier 3 {
  meta { page 131 }
  on test.MODIFIERS
  when has_talent("Superior Chirurgeon") and is_test("Medicae")
  then add modifier "superior chirurgeon" = 20; emit "Superior Chirurgeon", "first aid: ignore the Heavily Damaged penalty; Critical-damage patients are only -10"
}

# --- Coordinated Interrogation (tier 2, DH2 core p.124) --------------------------
# "He gains a +10 bonus to all Interrogation tests, and gains an additional +5
# for each other character participating in the interrogation who also has
# Coordinated Interrogation." The co-interrogator count is off-sheet \u2014 the +5s
# are surfaced as an advisory.
talent "Coordinated Interrogation" tier 2 {
  meta { page 124 }
  on test.MODIFIERS
  when has_talent("Coordinated Interrogation") and is_test("Interrogation")
  then add modifier "coordinated interrogation" = 10; emit "Coordinated Interrogation", "+5 more for each other participant who also has Coordinated Interrogation (counts as test assistance)"
}

# --- Divine Protection (tier 3, Enemies Within p.57) -----------------------------
# "When the Acolyte attacks using a weapon with the Spray quality, it only
# strikes enemies within the area of effect; the attack does not harm allies."
# Advisory \u2014 the engine models one representative Spray target.
talent "Divine Protection" tier 3 {
  meta { page 57 source "Dark Heresy 2e Enemies Within" }
  on POST_ROLL
  when has_talent("Divine Protection") and has_quality("Spray")
  then emit "Divine Protection", "the spray strikes only enemies in the area of effect \u2014 allies are unharmed"
}

# --- Iron Faith (tier 3, Enemies Beyond p.61) ------------------------------------
# "The character is immune to the effects of the Baneful Presence trait."
# Cancels the -10 injected by the Baneful Presence circumstance
# (circumstances.dsl, core p.135) at priority 100.
talent "Iron Faith" tier 3 {
  meta { page 61 source "Dark Heresy 2e Enemies Beyond" }
  on test.MODIFIERS
  priority 100
  when has_talent("Iron Faith") and has_circumstance("Baneful Presence")
  then cancel modifier "baneful presence"
}
`, "traits.dsl": 'dsl 3\npackage "dh2.core.traits" {\n  system "dh2"\n  source "Dark Heresy 2e Core Rulebook"\n}\n\n# DH2.0 traits \u2014 innate abilities (like talents, but NOT bought with XP).\n# Gated on has_trait("\u2026"). A character/creature\'s traits are supplied per\n# attack via traits: ["Brutal Charge (3)", \u2026].\n# Levelled traits read their value with trait_level("Name", default).\n\n# Brutal Charge (X): on a melee Charge, add X to the damage inflicted.\ntrait "Brutal Charge" {\n  on DAMAGE_MODS\n  priority 50\n  when has_trait("Brutal Charge") and is_melee and action == "Charge"\n  then add modifier "brutal charge" = trait_level("Brutal Charge", 0)\n}\n\n# --- Auto-Stabilised (DH2 core p.134) ------------------------------------------\n# "These beings always count as braced when firing heavy weapons \u2026 and not\n# suffer any penalties to hit." Cancels the Unbraced configuration penalty\n# (configurations.dsl, -30 per p.219).\ntrait "Auto-Stabilised" {\n  meta { page 134 }\n  on MODIFIERS\n  priority 100\n  when has_trait("Auto-Stabilised") and configuration("Unbraced")\n  then cancel modifier "unbraced"\n}\n\n# --- Fear (X) (DH2 core p.136, Table 4-5) ---------------------------------------\n# A character who encounters a Fear creature makes a Willpower test with a\n# penalty by rating: Disturbing (1) +0, Frightening (2) -10, Horrifying (3) -20,\n# Terrifying (4) -30. Runs in the GENERIC test pipeline: roll the Willpower test\n# via /api/test with testName "Fear" and the creature as `foe`\n# ({ foe: { traits: ["Fear (3)"] } }); on a failure the character rolls on\n# Table 8-11: Shock (p.287), +10 per degree of failure.\ntrait "Fear" {\n  meta { page 136 }\n  on test.MODIFIERS\n  when test_name == "Fear" and target.has_trait("Fear")\n  then add modifier "fear rating" = -10 * (target.trait_level("Fear", 1) - 1)\n}\n\n# --- From Beyond (DH2 core p.136) ------------------------------------------------\n# "Such a creature is immune to Fear, Pinning, Insanity points, and psychic\n# powers used to cloud, control, or delude its mind." Surfaces the immunity when\n# a Fear or Pinning test is rolled FOR the creature \u2014 no test is actually needed.\ntrait "From Beyond" {\n  meta { page 136 }\n  on test.MODIFIERS\n  priority 100\n  when (test_name == "Fear" or test_name == "Pinning") and has_trait("From Beyond")\n  then emit "From Beyond", "immune to Fear, Pinning, Insanity points, and mind-clouding psychic powers \u2014 no test is needed"\n}\n\n# --- Regeneration (X) (DH2 core p.137) --------------------------------------------\n# "Each round, at the start of its turn, the creature can make a Toughness test\n# to remove an amount of damage indicated in the parentheses." Upkeep policy:\n# the tick rolls the Toughness test against the encounter-stored stats; on a\n# pass the GM removes trait-rating damage (healing is advisory \u2014 wounds.taken\n# is not auto-reduced).\ntrait "Regeneration" {\n  meta { page 137 }\n  on upkeep.TURN_START\n  when has_trait("Regeneration")\n  then require_test "Toughness" 0 "no regeneration this round (a pass removes damage equal to the trait rating)"\n}\n\n# --- Sturdy (DH2 core p.138) --------------------------------------------------------\n# "Sturdy creatures \u2026 gain a +20 bonus to tests made to resist Grappling and\n# Knock Down actions, and uses of the Takedown talent." Generic test pipeline:\n# tag the resistance roll with the matching testName.\ntrait "Sturdy" {\n  meta { page 138 }\n  on test.MODIFIERS\n  when has_trait("Sturdy") and (test_name == "Grapple" or test_name == "Knock Down" or test_name == "Takedown")\n  then add modifier "sturdy" = 20\n}\n\n# Unnatural Characteristic (X) (DH2 core p.139) is NOT a trait rule \u2014 it is a\n# property of a characteristic, handled by the engine: +X to that characteristic\'s\n# bonus (Unnatural Strength \u2192 melee Strength Bonus; Unnatural Toughness \u2192 soak TB)\n# and \u2308X/2\u2309 bonus degrees of success on a successful test with it (WS/BS to-hit,\n# WS Parry, Ag Dodge). Supply it via the `unnatural:{ws,bs,s,ag}` object on the\n# attacker/defender (and `unnaturalToughness` for soak), exposed in the Roll UI as\n# the per-characteristic "Unnatural" inputs \u2014 see rollTest()/runToHit() in\n# lib/engine.mjs. (Previously a simplified flat-damage trait lived here; it was\n# superseded by the characteristic-based implementation.)\n', "conditions.dsl": `dsl 3
package "dh2.core.conditions" {
  system "dh2"
  source "Dark Heresy 2e Core Rulebook"
}

# Conditions currently applied to the character \u2014 transient states such as
# aiming or being on fire (most are listed on DH2 core p.242; others come from
# weapon qualities, e.g. Crippled, Stunned). Gated on has_condition("\u2026") and
# supplied per attack via conditions: ["On Fire", "Full Aim", \u2026]. The old key
# statuses[] and has_status() remain accepted as aliases.

# Aiming as a condition (an alternative to the Aim dropdown). Adds the aim bonus
# to the to-hit modifier set.
condition "Half Aim" {
  on MODIFIERS
  when has_condition("Half Aim")
  then add modifier "aim" = 10
}

condition "Full Aim" {
  on MODIFIERS
  when has_condition("Full Aim")
  then add modifier "aim" = 20
}

# On Fire! (DH2 core p.243): a burning creature takes 1d10 E to the body each round
# (armour does not protect; Toughness Bonus applies), must pass a Challenging (+0)
# Willpower test to act normally, and may spend a Hard (-20) Agility Full Action to
# extinguish itself. Applied by Flame weapons (Agility test or catch fire \u2014 see
# weapon-qualities.dsl). Attack-time: a burning attacker suffers -10 (distracted by
# the flames). Per-round: the upkeep tick (Phase 4 \u2014 EncounterState) declares the
# 1d10 burn at the start of the actor's turn.
condition "On Fire" {
  meta { page 243 }
  on MODIFIERS
  when has_condition("On Fire")
  then add modifier "on_fire" = -10
}
condition "On Fire" {
  meta { page 243 }
  on upkeep.TURN_START
  when has_condition("On Fire")
  then declare damage 1d10, "burning \u2014 Energy to the Body; armour does not protect, Toughness Bonus applies; Hard (-20) Agility Full Action to extinguish"
}

# Toxified (DH2 core p.150, applied by the Toxic (X) weapon quality): the
# character is poisoned. RAW: at the END of each of his turns the victim makes a
# Toughness test at \u221210\xD7X (the Toxic rating, carried as this condition's
# severity) or suffers 1d10 additional damage. FULLY IMPLEMENTED via the upkeep
# tick (Phase 4 \u2014 EncounterState): the end-of-turn test rolls against the
# actor's stored Toughness, and the 1d10 lands only on a failure. The POST_ROLL
# emit still surfaces the condition when a Toxified character acts.
condition "Toxified" {
  meta { page 150 }
  on POST_ROLL
  priority 0
  when has_condition("Toxified")
  then emit "Toxified", "poisoned: at the end of each turn, a Toughness test (\u221210\xD7severity) or 1d10 additional damage (DH2 core p.150)"
}
condition "Toxified" {
  meta { page 150 }
  on upkeep.TURN_END
  when has_condition("Toxified")
  then require_test "Toughness" (-10 * condition_severity("Toxified", 0)) "1d10 additional damage from the toxin" => damage 1d10
}

# Blood Loss (DH2 core p.244): "At the start of his turn, an affected character
# suffers 1 level of Fatigue. Once per round as a Free Action, he (or another
# character who can reach him) can attempt a Difficult (-10) Medicae test to
# remove this condition. \u2026 multiple Blood Loss conditions do not stack."
# Fatigue is not yet a tracked stat \u2014 the tick surfaces the level as an event.
# Die Hard (talents.dsl) suppresses this rule and rolls a Willpower test instead.
condition "Blood Loss" {
  meta { page 244 }
  on upkeep.TURN_START
  priority 50
  when has_condition("Blood Loss")
  then emit "Blood Loss", "suffers 1 level of Fatigue; a Difficult (-10) Medicae test (Free Action, once per round) removes the condition"
}
`, "circumstances.dsl": `dsl 3
package "dh2.core.circumstances" {
  system "dh2"
  source "Dark Heresy 2e Core Rulebook"
}

# Circumstances \u2014 situational modifiers derived from the environment or the
# framing of an action (not purchasable talents, not active conditions, not
# per-character configurations). Gated on has_circumstance("\u2026") (or a fact);
# eventually hook into a map/scene-aware system (see FOUNDRY_MIGRATION.md).
# Supplied per attack via circumstances: ["\u2026"] (entries may be structured objects
# { name, severity } for circumstances that carry a strength, e.g. Haywire Field).

# --- Darkness (DH2 core p.229) ----------------------------------------------
# Fighting in darkness: Weapon Skill tests suffer -20, Ballistic Skill tests -30.
circumstance "Darkness" {
  meta { page 229 }
  on MODIFIERS
  when has_circumstance("Darkness") and is_melee  then add modifier "darkness" = -20
  when has_circumstance("Darkness") and is_ranged then add modifier "darkness" = -30
}

# --- Haywire Field (DH2 core p.146, Table 5-4) ------------------------------
# An ENVIRONMENTAL field left by a Haywire weapon (see weapon-qualities.dsl). It is
# ONE circumstance carrying a severity (1-5 = Insignificant / Minor Disruption /
# Major Disruption / Dead Zone / Prolonged Dead Zone) rather than five separate
# conditions \u2014 RAW the field "lessens one step in severity each round", so a single
# severity that degrades models it cleanly. The Haywire roll establishes the field
# strength; set it via circumstances: [{ name: "Haywire Field", severity: N }].
# Powered ranged attacks (non-Primitive) suffer the field penalty, worsening by
# severity threshold: 2 Minor = -10, 3 Major = -20, 4-5 Dead Zone = -60 (technology
# ceases \u2014 powered weapons effectively cannot fire). Primitive weapons are exempt.
# (Unbraced moved to configurations.dsl \u2014 it is a per-shot stance the PLAYER
#  chooses, not an environmental circumstance.)

circumstance "Haywire Field" {
  meta { page 147 }
  on MODIFIERS
  when has_circumstance("Haywire Field") and is_ranged and not has_quality("Primitive") and circumstance_severity("Haywire Field", 0) == 2
    then add modifier "haywire field" = -10
  when has_circumstance("Haywire Field") and is_ranged and not has_quality("Primitive") and circumstance_severity("Haywire Field", 0) == 3
    then add modifier "haywire field" = -20
  when has_circumstance("Haywire Field") and is_ranged and not has_quality("Primitive") and circumstance_severity("Haywire Field", 0) >= 4
    then add modifier "haywire field" = -60
}

# --- Firing into Melee (DH2 core p.229) --------------------------------------
# "Ballistic Skill tests made to hit a target engaged in melee combat suffer a
# -20 penalty. If one or more characters engaged in the melee are Stunned,
# Helpless, or Unaware, this penalty is ignored." The exemption is GM-side:
# simply do not flag the circumstance when it applies. Injected at priority 10
# so the Target Selection talent (talents.dsl) can cancel it at 100.
circumstance "Firing into Melee" {
  meta { page 229 }
  on MODIFIERS
  priority 10
  when has_circumstance("Firing into Melee") and is_ranged
  then add modifier "firing_into_melee" = -20
}

# --- Baneful Presence (X) (DH2 core p.135) -----------------------------------
# A TRAIT of a daemonic foe, modelled as a circumstance on the SUFFERER's tests
# because the engine has no aura/range model: "All characters suffer a -10
# penalty to Willpower tests taken while within X metres of the creature."
# The GM flags the circumstance on Willpower-based tests rolled inside the
# radius \u2014 the Willpower-based test tags in use are "Willpower", "Fear",
# "Pinning". Cancelled outright by Iron Faith (talents.dsl, Enemies Beyond p.61).
circumstance "Baneful Presence" {
  meta { page 135 }
  on test.MODIFIERS
  priority 10
  when has_circumstance("Baneful Presence") and (is_test("Willpower") or is_test("Fear") or is_test("Pinning"))
  then add modifier "baneful presence" = -10
}
`, "configurations.dsl": `dsl 3
package "dh2.core.configurations" {
  system "dh2"
  source "Dark Heresy 2e Core Rulebook"
}

# Configurations \u2014 per-character toggles the player chooses for a shot/turn
# (grip, dual-wield, firing modes). Gated on configuration("\u2026") (firing_mode is
# an alias) and supplied per attack via configs: ["\u2026"] (the old firingModes[] is
# still accepted). Eventually set from the character sheet (FOUNDRY_MIGRATION.md).

# --- DualWield grips (replacing the old Off-Hand entry) -----------------------
# Two grip Configurations covering Two-Weapon Fighting (DH2 core p.228):
#   DualWield (main hand) \u2014 fighting with two weapons, this attack with the
#     MAIN hand. The Two-Weapon Wielder -20 keys off the dual_wielding fact
#     (talents.dsl); this rule surfaces the RAW talent requirement.
#   DualWield (off-hand)  \u2014 this attack uses the OFF hand: -20 unless
#     Ambidextrous (talents.dsl cancels it). Checked ALONE it models a single
#     weapon held in the off hand; checked WITH main-hand it is the off-hand
#     half of a dual-wield turn.
# The dual_wielding / firing_offhand facts read these configs OR the legacy
# combat:{dualWielding, firingOffhand} flags (vocabulary.mjs).
configuration "DualWield (main hand)" {
  meta { page 228 }
  on POST_ROLL
  priority 5
  when configuration("DualWield (main hand)") and not has_talent("Two-Weapon Wielder")
  then emit "DualWield", "RAW a secondary attack with the other weapon requires the Two-Weapon Wielder talent (Two-Weapon Fighting, p.228)"
}
configuration "DualWield (off-hand)" {
  meta { page 228 }
  on MODIFIERS
  priority 10
  when (configuration("DualWield (off-hand)") or firing_offhand) and not dual_wielding
  then add modifier "off_hand" = -20
}

# --- Unbraced heavy weapon (DH2 core p.219) \u2014 moved from Circumstances --------
# "If a character fires an unbraced Heavy weapon, he suffers a -30 penalty."
# A per-shot stance toggle (weapon class is not modelled); Auto-Stabilised
# (traits.dsl) cancels it.
configuration "Unbraced" {
  meta { page 219 }
  on MODIFIERS
  when configuration("Unbraced") and is_ranged
  then add modifier "unbraced" = -30
}

# --- Maximal: a high-power firing mode (DH2 core p.146) ----------------------
# Maximal is BOTH a weapon quality and a Configuration: the weapon QUALITY
# "Maximal" (a capability marker on the weapon's qualities list \u2014 recognised in
# availableQualities) GATES the Maximal Configuration. The rules below gate on the
# weapon HAVING the Maximal quality AND the Maximal config being toggled on, so the
# UI only offers (and the engine only applies) Maximal when the weapon supports it. Firing on Maximal: +1d10
# damage, +2 penetration, Blast value +2, and (per RAW) +10 m range, x3 ammo,
# gains Recharge \u2014 the last three are surfaced as a note (range-in-metres and ammo
# tracking are deferred \u2014 see POTENTIAL_FEATURES.md).
configuration "Maximal" {
  meta { page 147 }
  on DAMAGE_MODS
  when has_quality("Maximal") and configuration("Maximal")
  then add modifier "maximal" = 1d10
}
configuration "Maximal" {
  meta { page 147 }
  on PENETRATION
  when has_quality("Maximal") and configuration("Maximal")
  then set pen += 2
}
configuration "Maximal" {
  meta { page 147 }
  on PENETRATION
  priority 5
  when has_quality("Maximal") and configuration("Maximal")
  then bump_quality "Blast" by 2
}
# Firing on Maximal grants the Recharge quality this shot \u2014 added early (MODIFIERS)
# so the Recharge quality rule (POST_ROLL) sees it and fires. The note covers the
# range/ammo costs (no range-in-metres or ammo model yet \u2014 see POTENTIAL_FEATURES.md).
configuration "Maximal" {
  meta { page 147 }
  on MODIFIERS
  when has_quality("Maximal") and configuration("Maximal")
  then add_quality "Recharge"
}
configuration "Maximal" {
  meta { page 147 }
  on POST_ROLL
  when has_quality("Maximal") and configuration("Maximal")
  then emit "Maximal", "+10 m range and x3 ammunition this shot"
}
`, "mechanics.dsl": 'dsl 3\npackage "dh2.core.mechanics" {\n  system "dh2"\n  source "Dark Heresy 2e Core Rulebook"\n}\n\n# Weapon mechanics & craftsmanship \u2014 authored in the DSL.\n#\n# Jam is a base MECHANIC (not a weapon quality): a ranged weapon jams when the\n# attack roll exceeds the jam threshold (default 96 \u2192 jams on 97+). Qualities\n# (Reliable/Unreliable) and craftsmanship adjust `jam_threshold` BEFORE this\n# check runs (lower priority), so they compose. A threshold of 100 never jams.\n\nmechanic "Jam" {\n  on POST_ROLL\n  priority 50\n  when is_ranged and roll > jam_threshold\n  then emit "Jam", "The weapon jams!"; flag attack_failed\n}\n\n# ===== Weapon craftsmanship (DH2 core p.149) =================================\n# craftsmanship fact is "Poor" | "Common" | "Good" | "Best" (weapon.craftsmanship).\n\n# --- melee: WS modifier applies to every WS test made with the weapon, i.e.\n#     both attacks (MODIFIERS) and parries (PARRY). Best also adds +1 damage. ---\nmechanic "Poor Craftsmanship (melee)" {\n  on MODIFIERS  when is_melee and craftsmanship == "Poor"  then add modifier "craftsmanship" = -10\n}\nmechanic "Poor Craftsmanship (melee)" {\n  on PARRY  when craftsmanship == "Poor"  then add modifier "craftsmanship" = -10\n}\nmechanic "Good Craftsmanship (melee)" {\n  on MODIFIERS  when is_melee and craftsmanship == "Good"  then add modifier "craftsmanship" = 5\n}\nmechanic "Good Craftsmanship (melee)" {\n  on PARRY  when craftsmanship == "Good"  then add modifier "craftsmanship" = 5\n}\nmechanic "Best Craftsmanship (melee)" {\n  on MODIFIERS  when is_melee and craftsmanship == "Best"  then add modifier "craftsmanship" = 10\n}\nmechanic "Best Craftsmanship (melee)" {\n  on PARRY  when craftsmanship == "Best"  then add modifier "craftsmanship" = 10\n}\nmechanic "Best Craftsmanship (melee)" {\n  on DAMAGE_MODS  when is_melee and craftsmanship == "Best"  then add modifier "craftsmanship" = 1\n}\n\n# --- ranged: craftsmanship adjusts the jam threshold (priority 5, before the\n#     Reliable/Unreliable qualities at 10 and the base Jam mechanic at 50). ---\nmechanic "Poor Craftsmanship (ranged)" {\n  on POST_ROLL  priority 5  when is_ranged and craftsmanship == "Poor"  then set jam_threshold = 90\n}\nmechanic "Good Craftsmanship (ranged)" {\n  on POST_ROLL  priority 5  when is_ranged and craftsmanship == "Good"  then set jam_threshold = 99\n}\nmechanic "Best Craftsmanship (ranged)" {\n  on POST_ROLL  priority 5  when is_ranged and craftsmanship == "Best"  then set jam_threshold = 100\n}\n\n# --- auto-fire raises the jam chance: 94+ jams on Semi-Auto, Full Auto, and\n#     Suppressing Fire (p.223-224). Priority 15 (after craftsmanship at 5 and\n#     Reliable/Unreliable at 10): only ever LOWERS the threshold (a Poor weapon\n#     keeps its 90), and defers to Best craftsmanship ("never jams") and\n#     Reliable (jams only on very high rolls) rather than stomping them. ---\nmechanic "Auto-Fire Jam" {\n  meta { page 223 }\n  on POST_ROLL\n  priority 15\n  when is_ranged and jam_threshold > 93 and craftsmanship != "Best" and not has_quality("Reliable")\n   and (is_action("Semi-Auto Burst") or is_action("Full Auto Burst")\n        or is_action("Suppressing Fire (Semi)") or is_action("Suppressing Fire (Full)"))\n  then set jam_threshold = 93\n}\n', "roll-tables.dsl": `dsl 3
package "dh2.core.roll-tables" {
  system "dh2"
  source "Dark Heresy 2e Core Rulebook"
}

# DH2 roll tables \u2014 data for the \`roll_on\` action.
#
# A roll_table names a die and a set of <lo>[-<hi>]: "outcome" rows; an optional
# \`=> "Status", \u2026\` applies those statuses to the target when that row comes up.
# Rules invoke a table with \`roll_on "Table Name"\`; the engine rolls the die,
# finds the row, records the result, and applies any statuses. These tables are
# pure data \u2014 the scatter direction, Haywire field, and Hallucinogenic delusion
# all live here instead of being hard-coded in the engine.

# --- Scatter Diagram (DH2 core p.230) ---------------------------------------
# Invoked by Blast (and any scattering weapon) to determine WHICH WAY a missed
# shot lands. The engine uses the rolled value as the scatter direction.
roll_table "Scatter Diagram" {
  die 1d10
  1:  "directly beyond the target (overshoot)"
  2:  "beyond and to the right"
  3:  "to the right"
  4:  "short and to the right"
  5:  "directly short \u2014 back toward the firer"
  6:  "short and to the left"
  7:  "to the left"
  8:  "beyond and to the left"
  9:  "wide of the mark"
  10: "wildly off-axis"
}

# --- Haywire Field Effects (DH2 core p.146, Table 5\u20134) ----------------------
# Invoked on a hit by a Haywire weapon to determine the field strength.
roll_table "Haywire Field Effects" {
  die 1d10
  1-2:  "Insignificant \u2014 some machine spirits are unsettled, but no noticeable effect on nearby technology."
  3-4:  "Minor Disruption \u2014 powered actions (non-Primitive ranged attacks, Tech-Use, power-armour/cybernetic actions) suffer -10; power-armour move -1."
  5-6:  "Major Disruption \u2014 those actions suffer -20; power-armour move -3; technological melee weapons function as Primitive."
  7-8:  "Dead Zone \u2014 technology ceases; power armour unpowered (move 1); cybernetic organs cause 1 level of Fatigue per round."
  9-10: "Prolonged Dead Zone \u2014 as Dead Zone for 1d5 rounds, then lessens to Major Disruption."
}

# --- Hallucinogenic Effects (DH2 core p.145, Table 5\u20133) ----------------------
# Rolled when a target FAILS the Toughness test forced by a Hallucinogenic
# weapon. Some delusions impose conditions on the target (=> statuses).
roll_table "Hallucinogenic Effects" {
  die 1d10
  1:  "Bugsbugsbugs! He drops to the floor clawing at imaginary insects devouring his flesh." => "Prone", "Stunned"
  2:  "My hands\u2026! He drops everything and spends the duration staring at his hands, screaming." => "Stunned"
  3:  "They're coming through the walls! Each turn he fires at a random piece of terrain in sight."
  4:  "Nobody can see me! He wanders aimlessly, using a Full Action to move (retains Reactions)."
  5:  "I can fly! He flaps his arms; if above ground level he may hurl himself off in a random direction."
  6:  "They've got it in for me! Paranoid, he moves to cover out of line of sight and stays hidden."
  7:  "They got me! He collapses as if dead and counts as Helpless." => "Helpless"
  8:  "I'll take you all on! Filled with rage, he becomes Frenzied and attacks the closest opponent." => "Frenzied"
  9:  "I'm only little! He believes he has shrunk; all others count as having the Fear (3) trait to him."
  10: "The worms! Convinced a worm crawls up his leg, he attacks his own leg (1 hit, 1d5 DoS, normal damage)."
}

# --- Power Field weapon destruction (DH2 core p.148) ------------------------
# Rolled when a Power Field weapon SUCCESSFULLY Parries an attack made with a
# weapon that lacks Power Field (and is not Force / Warp / a Natural Weapon). On
# a 26 or higher, the attacker's weapon is destroyed.
roll_table "Power Field Destruction" {
  die 1d100
  1-25:   "The blow is turned aside; the attacker's weapon survives."
  26-100: "The power field shears clean through \u2014 the attacker's weapon is DESTROYED."
}

# --- Psychic Phenomena (DH2 core p.196, Table 6\u20132) ---------------------------
# Rolled by the power.* pipeline (Phase 6) when a Focus Power test triggers
# Phenomena: doubles normally, anything BUT doubles when pushing (p.194). The
# psyker's class, sustaining, and talents add to the roll (\`set phenomena_roll
# += \u2026\`); a result of 75+ chains into Table 6\u20133: Perils of the Warp.
roll_table "Psychic Phenomena" {
  die 1d100
  1-3:   "Dark Foreboding: A faint breeze blows past the psyker and those near him, and everyone gets the feeling that somewhere in the galaxy something unfortunate just happened."
  4-5:   "Warp Echo: For a few moments, all noises cause echoes, regardless of the surroundings."
  6-8:   "Unholy Stench: The air around the psyker becomes permeated with a bizarre and foul smell."
  9-11:  "Mind Warp: The psyker suffers a \u20135 penalty to Willpower tests until the start of his next turn as his own inherent phobias, suspicions, and hatreds surge to the surface of his mind in a wave of unbound emotion."
  12-14: "Hoarfrost: The temperature plummets for an instant, and a thin coating of frost forms to cover everything within 3d10 metres."
  15-17: "Aura of Taint: All animals within 1d100 metres become spooked and agitated; characters can use the Psyniscience skill to pinpoint the psyker as the cause."
  18-20: "Memory Worm: All people within line of sight of the psyker forget some trivial fact or minor personal memory."
  21-23: "Spoilage: Food and drink go bad in a 5d10 metre radius."
  24-26: "Haunting Breeze: Winds whip up around the psyker for a few moments, blowing light objects around and guttering fires within 3d10 metres."
  27-29: "Veil of Darkness: For a brief moment (effectively, until the end of the round), the area within 3d10 metres is plunged into immediate and impenetrable darkness."
  30-32: "Distorted Reflections: Mirrors and other reflective surfaces within a radius of 5d10 metres distort or shatter."
  33-35: "Breath Leech: Each character (including the psyker) within a 3d10 metre radius becomes short of breath for one round and cannot make any Run or Charge actions."
  36-38: "Daemonic Mask: For a fleeting moment, the psyker takes on a daemonic appearance and gains the Fear (1) trait until the start of the next turn. However, he also gains 1 Corruption point."
  39-41: "Unnatural Decay: All plant life within 3d10 metres of the psyker withers and dies."
  42-44: "Spectral Gale: Howling winds erupt around the psyker, requiring each character (including the psyker) within 4d10 metres to make an Easy (+30) Agility or Strength test to avoid being knocked Prone."
  45-47: "Bloody Tears: Blood weeps from stone and wood within 3d10 metres of the psyker. If there are any paintings, pict-displays, statues, or other representations of people inside this area, they appear to be crying blood."
  48-50: "The Earth Protests: The ground suddenly shakes, and each character (including the psyker) within a 5d10 metre radius must make an Ordinary (+10) Agility test or be knocked down."
  51-53: "Actinic Discharge: Static electricity fills the air within 5d10 metres causing hair to stand on end and unprotected electronics to short out, while the psyker is wreathed in eldritch lightning. The GM is free to resolve the specifics as needed, perhaps using Table 5\u20134: Haywire Field Effects (see page 147) to provide guidance."
  54-56: "Warp Ghosts: Ghostly apparitions fill the air within 3d10 metres around the psyker, flying about and howling in pain for a few brief moments. Each character in the radius (except the psyker himself) must test against Fear (1)."
  57-59: "Falling Upwards: Everything within 2d10 metres of the psyker (including the psyker himself) rises 1d10 metres into the air as gravity briefly ceases. Almost immediately, everything crashes back to earth, suffering falling damage as appropriate for the distances fallen."
  60-62: "Banshee Howl: A shrill keening rings out across the immediate area, shattering glass and forcing each living creature able to hear it (including the psyker) to pass a Challenging (+0) Toughness test or be deafened for 1d10 rounds."
  63-65: "The Furies: The Psyker is assailed by unseen horrors. He is slammed to the ground and suffers 1d5 Impact damage (ignoring Armour, but not Toughness bonus) and he must test against Fear (2)." => "Prone"
  66-68: "Shadow of the Warp: For a split second, the world changes in appearance, and everyone within 1d100 metres has a brief but horrific glimpse of the shadow of the Warp. Each character in the area (including the psyker) must make a Difficult (\u201310) Willpower test or gain 1d5 Corruption points."
  69-71: "Tech Scorn: The machine spirits reject these unnatural ways. All un-warded technology within 5d10 metres malfunctions momentarily, and all ranged weapons jam (see page 224). Each character (including the psyker) withing that range with cybernetic implants must pass an Ordinary (+10) Toughness test or suffer 1d5 Rending damage, ignoring Toughness bonus and Armour."
  72-74: "Warp Madness: A violent ripple of tainted discord causes all characters (except the psyker) within 2d10 metres to make a Difficult (\u201310) Willpower test; each character who fails gains 1d5 Corruption points and becomes Frenzied for 1 round (see page 127)."
  75-100: "Perils of the Warp: The Warp opens in a wild maelstrom of unnatural energy. Roll on Table 6\u20133: Perils of the Warp (page 197)."
}

# --- Perils of the Warp (DH2 core p.197, Table 6\u20133) --------------------------
# Chained from a Psychic Phenomena result of 75+. Modifiers accumulate under
# \`set perils_roll += \u2026\` (a Warp-tainted psyker's permanent +10, p.197).
roll_table "Perils of the Warp" {
  die 1d100
  1-5:   "The Gibbering: The psyker screams in pain as uncontrolled Warp energies surge through his unprepared mind. He must make a Challenging (+0) Willpower test or be Stunned for 1d5 rounds."
  6-9:   "Warp Burn: A violent burst of energy from the Warp smashes into the psyker\u2019s mind, sending him reeling. He suffers 2d5 Energy damage, ignoring Toughness bonus and Armour, and is Stunned for 1d5 rounds." => "Stunned"
  10-13: "Psychic Concussion: With a crack of energy, the psyker is knocked unconscious for 1d5 rounds, and everyone within 3d10 metres must make an Ordinary (+10) Willpower test or be Stunned for one round." => "Unconscious"
  14-18: "Psy Blast: There is an explosion of power and the psyker is thrown 3d10 metres into the air, plummeting to the ground moments later (see page 243 for rules concerning falling damage)."
  19-24: "Soul Sear: Warp power courses through the psyker\u2019s body, scorching his soul. The psyker cannot use any psychic powers for the next hour, and gains 2d5 Corruption points."
  25-30: "Locked In: The power cages the psyker\u2019s mind in an ethereal prison, tormented by visions of the Warp. The psyker falls to the ground Prone and Unconscious. At the beginning of each of his turns until he breaks free, he must spend a Full Action to make a Difficult (\u201310) Willpower test. If he succeeds, his mind is freed and restored to his body, haunted by his experiences but otherwise unharmed." => "Prone", "Unconscious"
  31-38: "Chronological Incontinence: Time warps around the psyker. He winks out of existence and reappears in 1d10 rounds (or one minute in narrative time) in the exact location. He suffers one point of permanent Toughness and Intelligence damage as his body and mind rebel against the experience, and gains 1d5 Corruption points."
  39-46: "Psychic Mirror: The psyker\u2019s power is turned back on him. Resolve the power\u2019s effects, but the power targets the psyker instead. If the power is beneficial, it deals 1d10+5 Energy damage (ignoring Armour) to the psyker\u2019s Body instead of having its normal effect."
  47-55: "Warp Whispers: The voices of Daemons fill the air within 4d10 metres of the psyker, whispering terrible secrets and shocking truths. Each character in range (including the psyker) must make a Hard (\u201320) Willpower test or gain 1d5 Corruption points and suffer an equal amount of Willpower damage. Whether or not the psyker passes the Willpower test, he suffers an additional 1d5+5 Willpower damage."
  56-58: "Vice Versa: The psyker\u2019s mind is thrown out of his body and into another nearby creature or person. The psyker and a random living creature (friend or foe, but not a Daemon, machine, or other \u201Csoulless\u201D entity) within 50 metres swap consciousness for 1d10 rounds. Each creature retains its Weapon Skill, Ballistic Skill, Intelligence, Perception, Willpower, and Fellowship during the swap, but uses the other characteristics of the host body. If either body is slain, the effect ends immediately and both parties return to their original bodies. Both suffer 1d5 Intelligence damage from the experience. If there are no creatures within range, the psyker becomes catatonic for 1d5 rounds while his mind wanders the Warp. This journey inflicts 1d10 Willpower damage, 1d10 Intelligence damage, and 1d10 Corruption points."
  59-67: "Dark Summoning: The Empyrean buckles and tears at the arrogance of the psyker, and a Plaguebearer (see page 415) or another lesser Daemon at the GM\u2019s discretion rips its way into existence. The pestilent fiend appears within 3d10 metres of the psyker, for a number of rounds equal to 1d5 plus the psyker\u2019s Toughness bonus. The psyker\u2019s turn immediately ends, and the Daemon takes its turn immediately. It detests the psyker and focuses all of its attacks upon the fool who unwittingly summoned it. It does not attack anyone else, even if others attack it; if the psyker is slain, it returns back to the Warp, satisfied with its kill."
  68-72: "Rending the Veil: The air vibrates with images of cackling Daemons and the kaleidoscopic fabric of the Warp is rendered visible to mortal eyes. All sentient creatures within 1d100 metres must test against Fear (2). The psyker must test against Fear (4) instead. This effect lasts for 1d5 rounds."
  73-78: "Blood Rain: A psychic storm erupts, covering an area of 5d10 metres. Each character in range (including the psyker) must make a Challenging (+0) Strength test or be knocked Prone. In addition to howling winds and rains of blood, any psychic powers used in the area for 1d5 rounds automatically invoke Perils of the Warp, in addition to any Psychic Phenomena caused. The psyker gains 1d5+1 Corruption points."
  79-82: "Cataclysmic Blast: The psyker\u2019s power overloads, arcing out in great bolts of Warp energy. Each character within 1d10 metres (including the psyker) takes 1d10 Energy damage with a Pen of 5. The psyker may not Dodge this, or stop the attack with a force field (see page 168). In addition, all of the psyker\u2019s clothing, armour, and gear is destroyed, leaving him naked and smoking on the ground, and he cannot use further powers for 1d5 hours after the event."
  83-86: "Mass Incursion: Chaos Furies (page 417) emerge from the Warp, hungry for souls. Each character within 1d100 metres of the psyker (including himself) must make a Hard (\u201320) Willpower test or gain 1d10 Corruption and Insanity points, and suffer 1d10 Willpower damage. Each character who succeeds is attacked physically by a Fury, which departs after 1d5 rounds."
  87-90: "Reality Quake: Reality buckles around the psyker, and an area radiating out 3d10 metres from him is sundered: solid objects alternately rot, burn, and freeze, and everyone and everything in the area suffers a single hit for 2d10 Rending damage that ignores Armour and cannot be Dodged. Warded objects, Daemons, and Untouchables halve the damage they would suffer."
  91-99: "Grand Incursion: A great and terrible Warp entity takes an interest in the psyker's flesh. Use the profile for Putricifex, Herald of Nurgle from page 416 (or another suitably powerful Daemon) to represent the attacker, who instantly makes an Opposed Very Hard (\u201320) Willpower test against the psyker. If the Daemon wins, it possesses the psyker's body for 1 hour per degree by which it won the test. The psyker gains 2d10 Insanity and Corruption points and is controlled by the Daemon until the effect ends. If he dies while possessed, the Daemon physically manifests for the remainder of the effect's duration. If the psyker wins the test, he suffers 2d10 Toughness damage, and forever adds +10 to all rolls on Table 6\u20132: Psychic Phenomena and Table 6\u20133: Perils of the Warp, as his polluted body now serves as a Warp conduit."
  100-100: "Annihilation: The psyker is immediately burned to ashes by the screaming fires of the Immaterium or dragged into the deepest maelstrom of the Warp. He cannot burn Fate to avert this death and is irrevocably destroyed. There is a chance that a daemonic entity of some sort appears in his place\u2014the type of Daemon is determined by the GM, based on how powerful the psyker was, as more powerful psykers draw more powerful Daemons. The percentage chance that the Daemon appears is equal to the psyker\u2019s Willpower characteristic (roll a 1d100, if the result is equal to or under the characteristic, the Daemon appears)."
}
`, "actions.dsl": 'dsl 3\npackage "dh2.core.actions" {\n  system "dh2"\n  source "Dark Heresy 2e Core Rulebook"\n}\n\n# Actions \u2014 every action a character can take (DH2 core p.219+). Each declares a\n# `type` (Half | Full | Reaction | Free) and zero or more `subtype` designations;\n# `attack` is sugar for `subtype attack` \u2014 the KEY subtype many rules read (via\n# is_attack / action_subtype("\u2026")), e.g. Defensive\'s -10 to attacks. Compiled once\n# into the actions registry at load ("checked at server startup"); other rules\n# hook on the current action via is_action("\u2026"), action_type, is_reaction(),\n# is_attack and action_subtype("\u2026"). To-hit modifiers for the attack actions still\n# live in the engine (combat-actions); these declarations own the taxonomy.\n\naction "Standard Attack"  { type Half  attack }\naction "Semi-Auto Burst"  { type Half  attack  subtype ranged }\naction "Full Auto Burst"  { type Half  attack  subtype ranged }\naction "All Out Attack"   { type Full  attack  subtype melee }\naction "Charge"           { type Full  attack  subtype melee }\naction "Called Shot"      { type Full  attack }\n# Swift Attack (p.225) and Lightning Attack (p.223) are HALF Actions in DH2 2e\n# (Table 7-1, p.222) \u2014 the melee multi-attacks, gated by their talents below.\naction "Swift Attack"     { type Half  attack  subtype melee }\naction "Lightning Attack" { type Half  attack  subtype melee }\n# Suppressing Fire (p.224): Full Action, needs a weapon capable of semi- or\n# full-automatic fire; the mode picks the kill-zone arc, hit cap, and the\n# Pinning difficulty (see the rules below).\naction "Suppressing Fire (Semi)" { type Full  attack  subtype ranged }\naction "Suppressing Fire (Full)" { type Full  attack  subtype ranged }\naction "Defensive Stance" { type Full }\naction "Aim"              { type Half }\n\n# Reactions \u2014 gate talents/qualities with is_reaction() or is_action("Parry").\naction "Parry"            { type Reaction }\naction "Dodge"            { type Reaction }\n\n# --- action legality (advisory) ------------------------------------------------\n# "This action may only be taken if the attacker has the \u2026 talent." The engine\n# resolves the roll anyway (the GM may house-rule); these surface the RAW gate\n# as a warning effect when the talent is missing.\nmechanic "Swift Attack (talent gate)" {\n  meta { page 225 }\n  on MODIFIERS\n  priority 5\n  when is_action("Swift Attack") and not has_talent("Swift Attack")\n  then emit "Swift Attack", "RAW this action may only be taken if the attacker has the Swift Attack talent (p.131)"\n}\n\nmechanic "Lightning Attack (talent gate)" {\n  meta { page 223 }\n  on MODIFIERS\n  priority 5\n  when is_action("Lightning Attack") and not has_talent("Lightning Attack")\n  then emit "Lightning Attack", "RAW this action may only be taken if the attacker has the Lightning Attack talent (p.129)"\n}\n\n# "Unbalanced or Unwieldy melee weapons cannot be used to make a Lightning\n# Attack." (p.223)\nmechanic "Lightning Attack (weapon restriction)" {\n  meta { page 223 }\n  on MODIFIERS\n  priority 5\n  when is_action("Lightning Attack") and (has_quality("Unbalanced") or has_quality("Unwieldy"))\n  then emit "Lightning Attack", "Unbalanced or Unwieldy melee weapons cannot be used to make a Lightning Attack"\n}\n\n# --- Suppressing Fire (DH2 core p.224) -------------------------------------------\n# Full Action: establish a kill zone (30\xB0 semi / 45\xB0 full arc), fire a burst,\n# and force every target in the zone to test Pinning \u2014 Difficult (-10) for\n# semi-auto, Hard (-20) for full auto \u2014 REGARDLESS of whether the Hard (-20)\n# BS test hits (the -20 is the action modifier; hits land on random targets,\n# one extra per two extra DoS, capped at the mode\'s rate of fire). The BS test\n# jams on 94+ (the Auto-Fire Jam mechanic) and cannot be voluntarily failed.\nmechanic "Suppressing Fire" {\n  meta { page 224 }\n  on POST_ROLL\n  priority 40\n  when is_action("Suppressing Fire (Semi)")\n    then emit "Suppressing Fire", "all targets in the 30 degree kill zone must pass a Difficult (-10) Pinning test or become Pinned (p.230); hits are assigned to RANDOM targets in the zone (the attacker cannot choose to fail the BS test)"\n  when is_action("Suppressing Fire (Full)")\n    then emit "Suppressing Fire", "all targets in the 45 degree kill zone must pass a Hard (-20) Pinning test or become Pinned (p.230); hits are assigned to RANDOM targets in the zone (the attacker cannot choose to fail the BS test)"\n}\n', "spec-lists.dsl": `dsl 3
package "dh2.core.spec-lists" {
  system "dh2"
  source "Dark Heresy 2e Core Rulebook"
}

# Specialization sets for SPECIALIST talents \u2014 the rulebook's own
# "Specialisations:" lines from Chapter IV (Talents & Traits), transcribed as
# data so the Builder offers a dropdown instead of a blank, and the DSL stays
# the single authorable home for them. \`open\` = the book itself leaves the set
# extensible ("Other", "\u2026at the GM's discretion"): consumers offer the options
# PLUS a write-in. Same-named spec_list declarations in campaign rule layers
# MERGE (union), so a campaign can add a weapon group without restating these.
#
# Open-ended specialist talents (Peer, Enemy, Exotic Weapon Training, Mastery)
# deliberately have NO list here \u2014 their specializations are user-supplied
# (Powers-of-Askellon groups, specific exotic weapons, any skill).

# Weapon Training talent (core rulebook, Chapter IV)
spec_list "Weapon Training" {
  "Bolt", "Chain", "Flame", "Heavy", "Las", "Launcher",
  "Melta", "Plasma", "Power", "Low-Tech", "Shock", "Solid Projectile"
}

# Resistance talent \u2014 the book's list ends in "Other": open by RAW
spec_list "Resistance" open {
  "Cold", "Fear", "Heat", "Poisons", "Psychic Powers", "Radiation", "Vacuum"
}

# Hatred talent \u2014 listed groups "and others including groups from the sidebar"
spec_list "Hatred" open {
  "Chaos Space Marines", "Daemons", "Mutants", "Psykers", "Xenos (specific)"
}

spec_list "Constant Vigilance" {
  "Intelligence", "Perception"
}

# The ranged/melee pair shared by several combat talents
spec_list "Inescapable Attack" { "Ranged", "Melee" }
spec_list "Precision Killer" { "Ranged", "Melee" }
spec_list "Deathdealer" { "Ranged", "Melee" }
spec_list "Two-Weapon Wielder" { "Ranged", "Melee" }

# Mechadendrite Use \u2014 "two broad categories" (core rulebook, Chapter IV)
spec_list "Mechadendrite Use" {
  "Weapon", "Utility"
}
`, "psychic.dsl": `dsl 3
package "dh2.core.psychic" {
  system "dh2"
  source "Dark Heresy 2e Core Rulebook"
}

# PSYCHIC POWERS (Phase 6) \u2014 the content of the power.* pipeline (Chapter VI).
# The engine (resolveFocusPower) owns the mechanism: psy strength and the push
# penalty (p.194), the class push caps (Table 6\u20131), the Focus Power d100 and
# the doubles test, the opposed resist, the Table 6\u20132 \u2192 6\u20133 chain, and the
# attack-mode hit counts (p.198). Everything that VARIES by psyker class,
# circumstance, or talent is authored here as data:
#   - the per-class and sustaining modifiers to the Phenomena roll,
#   - the psychic talents (Favoured by the Warp, Warp Conduit, Warp Lock,
#     Bastion of Iron Will, Strong Minded),
#   - the Warp-tainted condition left by a survived Grand Incursion.
# The Force weapon's Focus Power rider lives with its quality in
# weapon-qualities.dsl. Tables: roll-tables.dsl.

# --- Table 6\u20131: Psychic Strength \u2014 class modifiers to Table 6\u20132 (p.195) --------
# Bound psykers roll Table 6\u20132 unmodified. Unbound psykers add +10 on doubles,
# or +5 per point pushed (their cap of +4 yields the printed +20 maximum).
# Daemonic psykers add +10 on doubles, or +10 per point pushed (cap +3 \u2192 +30),
# and are not affected by the result unless it is Perils of the Warp.
mechanic "Unbound psyker (Phenomena)" {
  meta { page 195 }
  on power.POST_ROLL
  priority 10
  when psyker_class == "unbound" and not is_pushing then set phenomena_roll += 10
  when psyker_class == "unbound" and is_pushing then set phenomena_roll += 5 * push
}

mechanic "Daemonic psyker (Phenomena)" {
  meta { page 195 }
  on power.POST_ROLL
  priority 10
  when psyker_class == "daemonic" and not is_pushing then set phenomena_roll += 10
  when psyker_class == "daemonic" and is_pushing then set phenomena_roll += 10 * push
  when psyker_class == "daemonic" then emit "Daemonic psyker", "not affected by the Psychic Phenomena unless the result is Perils of the Warp \u2014 though those around him might be (Table 6\u20131)"
}

# --- Sustaining psychic powers (p.198) ------------------------------------------
# "Should the psyker cause Psychic Phenomena while sustaining more than one
# power, he must add +10 to the result rolled on Table 6\u20132 for every power
# after the first he is sustaining." (The matching psy-rating reduction is
# engine mechanism \u2014 see psy.final.)
mechanic "Sustaining powers (Phenomena)" {
  meta { page 198 }
  on power.POST_ROLL
  priority 10
  when sustained >= 2 then set phenomena_roll += 10 * (sustained - 1)
}

# --- Warp-tainted (Perils 91\u201399, Grand Incursion survived; p.197) --------------
# "\u2026forever adds +10 to all rolls on Table 6\u20132: Psychic Phenomena and Table
# 6\u20133: Perils of the Warp, as his polluted body now serves as a Warp conduit."
condition "Warp-Tainted" {
  meta { page 197 }
  on power.POST_ROLL
  priority 10
  when has_condition("Warp-Tainted") then set phenomena_roll += 10; set perils_roll += 10
}

# --- Favoured by the Warp (tier 3, p.130) -----------------------------------------
# "Whenever this character rolls on Table 6\u20132: Psychic Phenomena, so long as he
# does not receive the Perils of the Warp result, he may roll a second time and
# choose which result he receives." The engine rolls again and keeps the LOWER;
# both rolls are reported so the player can choose the other.
talent "Favoured by the Warp" tier 3 {
  meta { page 130 }
  on power.PHENOMENA
  when has_talent("Favoured by the Warp") and phenomena_roll < 75 then flag reroll_phenomena
}

# --- Warp Conduit (tier 2, p.132) ---------------------------------------------------
# "When Pushing, before rolling his Focus Power test the character may spend one
# Fate Point to add an additional 1d5 to the effective psy rating of the power.
# \u2026 he adds +30 to rolls on Table 6\u20132: Psychic Phenomena when he makes as a
# result of this talent." Spending the Fate point is the per-use
# configuration "Warp Conduit (Fate)"; the 1d5 raises potency only \u2014 the \u221210/pt
# push penalty stays on the rating the psyker chose.
talent "Warp Conduit" tier 2 {
  meta { page 132 }
  on power.MODIFIERS
  when has_talent("Warp Conduit") and configuration("Warp Conduit (Fate)") and is_pushing
  then set effective_psy_rating += 1d5; set phenomena_roll += 30; emit "Warp Conduit", "Fate Point spent: +1d5 effective psy rating for this power; +30 on Table 6\u20132"
}

# --- Warp Lock (tier 3, p.133) ------------------------------------------------------
# "Once per game session, he may ignore the Psychic Phenomena he has rolled
# (including the Perils of the Warp result \u2026), completely negating its effects.
# \u2026 He suffers 1d5 Energy damage to the Head location (not reduced by Armour or
# Toughness) as a result, and cannot make any Focus Power tests or sustain other
# psychic powers until the beginning of his next turn." Used via the
# configuration "Warp Lock" (once per session \u2014 the GM tracks it).
talent "Warp Lock" tier 3 {
  meta { page 133 }
  on power.POST_ROLL
  priority 100
  when has_talent("Warp Lock") and configuration("Warp Lock") and phenomena
  then flag no_phenomena; declare damage 1d5, "Warp Lock: Energy damage to the Head, not reduced by Armour or Toughness; no Focus Power tests or sustaining until the beginning of his next turn (once per session)"
}

# --- Resisting psychic powers: the test.* side ---------------------------------------
# An opposed Focus Power runs the resister's Willpower test through the test.*
# pipeline as "Psychic Powers" (the engine adds 2 \xD7 psy rating for a resisting
# psyker, p.195). Resistance (Psychic Powers) lives in talents.dsl.

# Bastion of Iron Will (tier 3, p.122): "He adds 5 x his psy rating to any
# Opposed test he makes when defending against psychic powers."
talent "Bastion of Iron Will" tier 3 {
  meta { page 122 }
  on test.MODIFIERS
  when has_talent("Bastion of Iron Will") and is_test("Psychic Powers") and psy_rating > 0
  then add modifier "bastion of iron will" = 5 * psy_rating
}

# Strong Minded (tier 2, p.131): "He can re-roll failed Willpower tests to resist
# any psychic powers that affect his mind. This talent does not affect psychic
# powers that have a physical effect, such as Smite or Assail."
talent "Strong Minded" tier 2 {
  meta { page 131 }
  on test.POST_ROLL
  when has_talent("Strong Minded") and is_test("Psychic Powers") and not success
  then emit "Strong Minded", "may re-roll this failed Willpower test if the power affects his mind (not physical-effect powers such as Smite or Assail)"
}
` };
  var weaponsJson = { "_source": "codified-systems/dark_heresy_2e/data/weapons.json", "count": 144, "weapons": [{ "id": "bolt_pistol", "name": "Bolt Pistol", "class": "Pistol", "group": "Bolt", "isMelee": false, "damage": "1d10+5", "sbMultiplier": 0, "damageType": "Explosive", "pen": 4, "rof": { "single": true, "burst": 2, "full": 0 }, "range_m": 30, "qualities": ["Tearing"], "source": "src_dh2_core_p151" }, { "id": "boltgun", "name": "Boltgun", "class": "Basic", "group": "Bolt", "isMelee": false, "damage": "1d10+5", "sbMultiplier": 0, "damageType": "Explosive", "pen": 4, "rof": { "single": true, "burst": 3, "full": 0 }, "range_m": 100, "qualities": ["Tearing"], "source": "src_dh2_core_p151" }, { "id": "heavy_bolter", "name": "Heavy Bolter", "class": "Heavy", "group": "Bolt", "isMelee": false, "damage": "1d10+8", "sbMultiplier": 0, "damageType": "Explosive", "pen": 5, "rof": { "single": false, "burst": 0, "full": 6 }, "range_m": 150, "qualities": ["Tearing"], "source": "src_dh2_core_p151" }, { "id": "storm_bolter", "name": "Storm Bolter", "class": "Basic", "group": "Bolt", "isMelee": false, "damage": "1d10+5", "sbMultiplier": 0, "damageType": "Explosive", "pen": 4, "rof": { "single": true, "burst": 2, "full": 4 }, "range_m": 90, "qualities": ["Storm", "Tearing"], "source": "src_dh2_core_p151" }, { "id": "hand_flamer", "name": "Hand Flamer", "class": "Pistol", "group": "Flame", "isMelee": false, "damage": "1d10+4", "sbMultiplier": 0, "damageType": "Energy", "pen": 2, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 10, "qualities": ["Flame", "Spray"], "source": "src_dh2_core_p151" }, { "id": "flamer", "name": "Flamer", "class": "Basic", "group": "Flame", "isMelee": false, "damage": "1d10+4", "sbMultiplier": 0, "damageType": "Energy", "pen": 2, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 20, "qualities": ["Flame", "Spray"], "source": "src_dh2_core_p151" }, { "id": "heavy_flamer", "name": "Heavy Flamer", "class": "Heavy", "group": "Flame", "isMelee": false, "damage": "1d10+5", "sbMultiplier": 0, "damageType": "Energy", "pen": 4, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 30, "qualities": ["Flame", "Spray"], "source": "src_dh2_core_p151" }, { "id": "laspistol", "name": "Laspistol", "class": "Pistol", "group": "Las", "isMelee": false, "damage": "1d10+2", "sbMultiplier": 0, "damageType": "Energy", "pen": 0, "rof": { "single": true, "burst": 2, "full": 0 }, "range_m": 30, "qualities": ["Reliable"], "source": "src_dh2_core_p151" }, { "id": "lasgun", "name": "Lasgun", "class": "Basic", "group": "Las", "isMelee": false, "damage": "1d10+3", "sbMultiplier": 0, "damageType": "Energy", "pen": 0, "rof": { "single": true, "burst": 3, "full": 0 }, "range_m": 100, "qualities": ["Reliable"], "source": "src_dh2_core_p151" }, { "id": "laslock", "name": "Laslock", "class": "Basic", "group": "Las", "isMelee": false, "damage": "1d10+4", "sbMultiplier": 0, "damageType": "Energy", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 70, "qualities": ["Unreliable"], "source": "src_dh2_core_p151" }, { "id": "long_las", "name": "Long Las", "class": "Basic", "group": "Las", "isMelee": false, "damage": "1d10+3", "sbMultiplier": 0, "damageType": "Energy", "pen": 1, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 150, "qualities": ["Accurate", "Felling (4)", "Reliable"], "source": "src_dh2_core_p151" }, { "id": "hot_shot_laspistol", "name": "Hot-shot Laspistol", "class": "Pistol", "group": "Las", "isMelee": false, "damage": "1d10+4", "sbMultiplier": 0, "damageType": "Energy", "pen": 7, "rof": { "single": true, "burst": 2, "full": 0 }, "range_m": 20, "qualities": [], "source": "src_dh2_core_p151" }, { "id": "hot_shot_lasgun", "name": "Hot-shot Lasgun", "class": "Basic", "group": "Las", "isMelee": false, "damage": "1d10+4", "sbMultiplier": 0, "damageType": "Energy", "pen": 7, "rof": { "single": true, "burst": 3, "full": 0 }, "range_m": 60, "qualities": [], "source": "src_dh2_core_p151" }, { "id": "bow", "name": "Bow", "class": "Basic", "group": "Low-Tech", "isMelee": false, "damage": "1d10", "sbMultiplier": 0, "damageType": "Rending", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 30, "qualities": ["Primitive (6)", "Reliable"], "source": "src_dh2_core_p151" }, { "id": "crossbow", "name": "Crossbow", "class": "Basic", "group": "Low-Tech", "isMelee": false, "damage": "1d10", "sbMultiplier": 0, "damageType": "Rending", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 30, "qualities": ["Primitive (7)"], "source": "src_dh2_core_p151" }, { "id": "inferno_pistol", "name": "Inferno Pistol", "class": "Pistol", "group": "Melta", "isMelee": false, "damage": "2d10+10", "sbMultiplier": 0, "damageType": "Energy", "pen": 12, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 10, "qualities": ["Melta"], "source": "src_dh2_core_p151" }, { "id": "meltagun", "name": "Meltagun", "class": "Basic", "group": "Melta", "isMelee": false, "damage": "2d10+10", "sbMultiplier": 0, "damageType": "Energy", "pen": 12, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 20, "qualities": ["Melta"], "source": "src_dh2_core_p151" }, { "id": "plasma_pistol", "name": "Plasma Pistol", "class": "Pistol", "group": "Plasma", "isMelee": false, "damage": "1d10+6", "sbMultiplier": 0, "damageType": "Energy", "pen": 6, "rof": { "single": true, "burst": 2, "full": 0 }, "range_m": 30, "qualities": ["Maximal", "Overheats"], "source": "src_dh2_core_p152" }, { "id": "plasma_gun", "name": "Plasma Gun", "class": "Basic", "group": "Plasma", "isMelee": false, "damage": "1d10+7", "sbMultiplier": 0, "damageType": "Energy", "pen": 6, "rof": { "single": true, "burst": 2, "full": 0 }, "range_m": 90, "qualities": ["Maximal", "Overheats"], "source": "src_dh2_core_p152" }, { "id": "autopistol", "name": "Autopistol", "class": "Pistol", "group": "SP", "isMelee": false, "damage": "1d10+2", "sbMultiplier": 0, "damageType": "Impact", "pen": 0, "rof": { "single": true, "burst": 0, "full": 6 }, "range_m": 30, "qualities": [], "source": "src_dh2_core_p152" }, { "id": "autogun", "name": "Autogun", "class": "Basic", "group": "SP", "isMelee": false, "damage": "1d10+3", "sbMultiplier": 0, "damageType": "Impact", "pen": 0, "rof": { "single": true, "burst": 3, "full": 10 }, "range_m": 100, "qualities": [], "source": "src_dh2_core_p152" }, { "id": "autocannon", "name": "Autocannon", "class": "Heavy", "group": "SP", "isMelee": false, "damage": "3d10+8", "sbMultiplier": 0, "damageType": "Impact", "pen": 6, "rof": { "single": true, "burst": 3, "full": 0 }, "range_m": 300, "qualities": ["Reliable"], "source": "src_dh2_core_p152" }, { "id": "hand_cannon", "name": "Hand Cannon", "class": "Pistol", "group": "SP", "isMelee": false, "damage": "1d10+4", "sbMultiplier": 0, "damageType": "Impact", "pen": 2, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 35, "qualities": [], "source": "src_dh2_core_p152" }, { "id": "heavy_stubber", "name": "Heavy Stubber", "class": "Heavy", "group": "SP", "isMelee": false, "damage": "1d10+4", "sbMultiplier": 0, "damageType": "Impact", "pen": 3, "rof": { "single": false, "burst": 0, "full": 8 }, "range_m": 100, "qualities": [], "source": "src_dh2_core_p152" }, { "id": "shotgun", "name": "Shotgun", "class": "Basic", "group": "SP", "isMelee": false, "damage": "1d10+4", "sbMultiplier": 0, "damageType": "Impact", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 30, "qualities": ["Scatter"], "source": "src_dh2_core_p152" }, { "id": "combat_shotgun", "name": "Shotgun (Combat)", "class": "Basic", "group": "SP", "isMelee": false, "damage": "1d10+4", "sbMultiplier": 0, "damageType": "Impact", "pen": 0, "rof": { "single": true, "burst": 3, "full": 0 }, "range_m": 30, "qualities": ["Scatter"], "source": "src_dh2_core_p152" }, { "id": "sniper_rifle", "name": "Sniper Rifle", "class": "Basic", "group": "SP", "isMelee": false, "damage": "1d10+4", "sbMultiplier": 0, "damageType": "Impact", "pen": 3, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 200, "qualities": ["Accurate", "Reliable"], "source": "src_dh2_core_p152" }, { "id": "stub_automatic", "name": "Stub Automatic", "class": "Pistol", "group": "SP", "isMelee": false, "damage": "1d10+3", "sbMultiplier": 0, "damageType": "Impact", "pen": 0, "rof": { "single": true, "burst": 3, "full": 0 }, "range_m": 30, "qualities": [], "source": "src_dh2_core_p152" }, { "id": "stub_revolver", "name": "Stub Revolver", "class": "Pistol", "group": "SP", "isMelee": false, "damage": "1d10+3", "sbMultiplier": 0, "damageType": "Impact", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 30, "qualities": ["Reliable"], "source": "src_dh2_core_p152" }, { "id": "grav_pistol", "name": "Grav Pistol", "class": "Pistol", "group": "Exotic", "isMelee": false, "damage": "1d10+3", "sbMultiplier": 0, "damageType": "Impact", "pen": 6, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 15, "qualities": ["Concussive (1)", "Graviton"], "source": "src_dh2_core_p152" }, { "id": "graviton_gun", "name": "Graviton Gun", "class": "Basic", "group": "Exotic", "isMelee": false, "damage": "1d10+6", "sbMultiplier": 0, "damageType": "Impact", "pen": 8, "rof": { "single": true, "burst": 3, "full": 0 }, "range_m": 30, "qualities": ["Concussive (2)", "Graviton"], "source": "src_dh2_core_p152" }, { "id": "needle_pistol", "name": "Needle Pistol", "class": "Pistol", "group": "Exotic", "isMelee": false, "damage": "1d10", "sbMultiplier": 0, "damageType": "Rending", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 30, "qualities": ["Accurate", "Felling (1)", "Toxic (5)"], "source": "src_dh2_core_p152" }, { "id": "needle_rifle", "name": "Needle Rifle", "class": "Basic", "group": "Exotic", "isMelee": false, "damage": "1d10", "sbMultiplier": 0, "damageType": "Rending", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 180, "qualities": ["Accurate", "Felling (1)", "Toxic (5)"], "source": "src_dh2_core_p152" }, { "id": "frag_grenade", "name": "Frag Grenade", "class": "Thrown", "group": "Grenade", "isMelee": false, "damage": "2d10", "sbMultiplier": 0, "damageType": "Explosive", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": "SBx3", "qualities": ["Blast (3)"], "source": "src_dh2_core_p157" }, { "id": "krak_grenade", "name": "Krak Grenade", "class": "Thrown", "group": "Grenade", "isMelee": false, "damage": "2d10+4", "sbMultiplier": 0, "damageType": "Explosive", "pen": 6, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": "SBx3", "qualities": ["Concussive (0)"], "source": "src_dh2_core_p157" }, { "id": "frag_missile", "name": "Frag Missile", "class": "Missile", "group": "Missile", "isMelee": false, "damage": "2d10+2", "sbMultiplier": 0, "damageType": "Explosive", "pen": 2, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Blast (5)"], "source": "src_dh2_core_p157" }, { "id": "krak_missile", "name": "Krak Missile", "class": "Missile", "group": "Missile", "isMelee": false, "damage": "3d10+8", "sbMultiplier": 0, "damageType": "Explosive", "pen": 8, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Concussive (3)", "Proven (2)"], "source": "src_dh2_core_p157" }, { "id": "fire_bomb", "name": "Fire Bomb", "class": "Thrown", "group": "Explosive", "isMelee": false, "damage": "1d10+2", "sbMultiplier": 0, "damageType": "Energy", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": "SBx3", "qualities": ["Blast (2)", "Flame"], "source": "src_dh2_core_p157" }, { "id": "melta_bomb", "name": "Melta Bomb", "class": "Placed", "group": "Explosive", "isMelee": false, "damage": "6d10", "sbMultiplier": 0, "damageType": "Energy", "pen": 12, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Blast (2)", "Flame", "Melta"], "source": "src_dh2_core_p157" }, { "id": "chainaxe", "name": "Chainaxe", "class": "Melee", "group": "Chain", "isMelee": true, "damage": "1d10+4", "sbMultiplier": 0, "damageType": "Rending", "pen": 2, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Tearing", "Two-Handed"], "source": "src_dh2_core_p159" }, { "id": "chainblade", "name": "Chainblade", "class": "Melee", "group": "Chain", "isMelee": true, "damage": "1d10+1", "sbMultiplier": 0, "damageType": "Rending", "pen": 1, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Tearing"], "source": "src_dh2_core_p159" }, { "id": "chainsword", "name": "Chainsword", "class": "Melee", "group": "Chain", "isMelee": true, "damage": "1d10+2", "sbMultiplier": 0, "damageType": "Rending", "pen": 2, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Balanced", "Tearing"], "source": "src_dh2_core_p159" }, { "id": "eviscerator", "name": "Eviscerator", "class": "Melee", "group": "Chain", "isMelee": true, "damage": "2d10", "sbMultiplier": 0, "damageType": "Rending", "pen": 9, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Razor Sharp", "Tearing", "Two-Handed", "Unwieldy"], "source": "src_dh2_core_p159" }, { "id": "force_sword", "name": "Force Sword", "class": "Melee", "group": "Force", "isMelee": true, "damage": "1d10+1", "sbMultiplier": 0, "damageType": "Rending", "pen": 2, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Balanced", "Force"], "source": "src_dh2_core_p159" }, { "id": "force_staff", "name": "Force Staff", "class": "Melee", "group": "Force", "isMelee": true, "damage": "1d10", "sbMultiplier": 0, "damageType": "Impact", "pen": 2, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Force", "Two-Handed"], "source": "src_dh2_core_p159" }, { "id": "great_weapon", "name": "Great Weapon", "class": "Melee", "group": "Low-Tech", "isMelee": true, "damage": "2d10", "sbMultiplier": 0, "damageType": "Rending", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Unbalanced", "Two-Handed"], "source": "src_dh2_core_p159" }, { "id": "hunting_lance", "name": "Hunting Lance", "class": "Melee", "group": "Low-Tech", "isMelee": true, "damage": "2d10+3", "sbMultiplier": 0, "damageType": "Explosive", "pen": 7, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Concussive (3)"], "source": "src_dh2_core_p159" }, { "id": "improvised", "name": "Improvised", "class": "Melee", "group": "Low-Tech", "isMelee": true, "damage": "1d10-2", "sbMultiplier": 0, "damageType": "Impact", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Primitive (7)", "Unbalanced"], "source": "src_dh2_core_p159" }, { "id": "knife", "name": "Knife", "class": "Melee/Thrown", "group": "Low-Tech", "isMelee": true, "damage": "1d5", "sbMultiplier": 0, "damageType": "Rending", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 5, "qualities": [], "source": "src_dh2_core_p159" }, { "id": "shield", "name": "Shield", "class": "Melee", "group": "Low-Tech", "isMelee": true, "damage": "1d5", "sbMultiplier": 0, "damageType": "Impact", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Defensive"], "source": "src_dh2_core_p159" }, { "id": "spear", "name": "Spear", "class": "Melee", "group": "Low-Tech", "isMelee": true, "damage": "1d10", "sbMultiplier": 0, "damageType": "Rending", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Primitive (8)", "Two-Handed"], "source": "src_dh2_core_p159" }, { "id": "staff", "name": "Staff", "class": "Melee", "group": "Low-Tech", "isMelee": true, "damage": "1d10", "sbMultiplier": 0, "damageType": "Impact", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Balanced", "Primitive (7)", "Two-Handed"], "source": "src_dh2_core_p159" }, { "id": "sword", "name": "Sword", "class": "Melee", "group": "Low-Tech", "isMelee": true, "damage": "1d10", "sbMultiplier": 0, "damageType": "Rending", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Balanced"], "source": "src_dh2_core_p159" }, { "id": "truncheon", "name": "Truncheon", "class": "Melee", "group": "Low-Tech", "isMelee": true, "damage": "1d10", "sbMultiplier": 0, "damageType": "Impact", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Primitive (7)"], "source": "src_dh2_core_p159" }, { "id": "warhammer", "name": "Warhammer", "class": "Melee", "group": "Low-Tech", "isMelee": true, "damage": "1d10+3", "sbMultiplier": 0, "damageType": "Impact", "pen": 1, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Concussive (1)", "Primitive (8)", "Two-Handed"], "source": "src_dh2_core_p159" }, { "id": "whip", "name": "Whip", "class": "Melee", "group": "Low-Tech", "isMelee": true, "damage": "1d10", "sbMultiplier": 0, "damageType": "Rending", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 3, "qualities": ["Flexible", "Primitive (6)"], "source": "src_dh2_core_p159" }, { "id": "omnissian_axe", "name": "Omnissian Axe", "class": "Melee", "group": "Power", "isMelee": true, "damage": "2d10+4", "sbMultiplier": 0, "damageType": "Energy", "pen": 6, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Power Field", "Unbalanced", "Two-Handed"], "source": "src_dh2_core_p159" }, { "id": "power_fist", "name": "Power Fist", "class": "Melee", "group": "Power", "isMelee": true, "damage": "2d10", "sbMultiplier": 2, "damageType": "Energy", "pen": 9, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Power Field", "Unwieldy", "Special: SB x2 damage"], "source": "src_dh2_core_p159" }, { "id": "power_sword", "name": "Power Sword", "class": "Melee", "group": "Power", "isMelee": true, "damage": "1d10+5", "sbMultiplier": 0, "damageType": "Energy", "pen": 5, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Balanced", "Power Field"], "source": "src_dh2_core_p159" }, { "id": "power_axe", "name": "Power Axe", "class": "Melee", "group": "Power", "isMelee": true, "damage": "1d10+7", "sbMultiplier": 0, "damageType": "Energy", "pen": 7, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Power Field", "Unbalanced", "Two-Handed"], "source": "src_dh2_core_p159" }, { "id": "power_maul_high", "name": "Power Maul (High)", "class": "Melee", "group": "Power", "isMelee": true, "damage": "1d10+5", "sbMultiplier": 0, "damageType": "Energy", "pen": 4, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Power Field", "Shocking"], "source": "src_dh2_core_p159" }, { "id": "power_maul_low", "name": "Power Maul (Low)", "class": "Melee", "group": "Power", "isMelee": true, "damage": "1d10+1", "sbMultiplier": 0, "damageType": "Energy", "pen": 2, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Shocking"], "source": "src_dh2_core_p159" }, { "id": "shock_maul", "name": "Shock Maul", "class": "Melee", "group": "Shock", "isMelee": true, "damage": "1d10+3", "sbMultiplier": 0, "damageType": "Impact", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Shocking"], "source": "src_dh2_core_p159" }, { "id": "shock_whip", "name": "Shock Whip", "class": "Melee", "group": "Shock", "isMelee": true, "damage": "1d10+1", "sbMultiplier": 0, "damageType": "Impact", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 3, "qualities": ["Flexible", "Shocking"], "source": "src_dh2_core_p159" }, { "id": "godwyn_deaz_bolt_pistol", "name": "Godwyn-De'az Bolt Pistol", "class": "Pistol", "group": "Bolt", "isMelee": false, "damage": "1d10+5", "sbMultiplier": 0, "damageType": "Explosive", "pen": 4, "rof": { "single": true, "burst": 2, "full": 0 }, "range_m": 40, "qualities": ["Reliable", "Tearing"], "source": "src_dh2_within_p42" }, { "id": "godwyn_deaz_bolter", "name": "Godwyn-De'az Bolter", "class": "Basic", "group": "Bolt", "isMelee": false, "damage": "1d10+5", "sbMultiplier": 0, "damageType": "Explosive", "pen": 4, "rof": { "single": true, "burst": 2, "full": 0 }, "range_m": 90, "qualities": ["Reliable", "Tearing"], "source": "src_dh2_within_p42" }, { "id": "godwyn_deaz_heavy_bolter", "name": "Godwyn-De'az Heavy Bolter", "class": "Heavy", "group": "Bolt", "isMelee": false, "damage": "1d10+8", "sbMultiplier": 0, "damageType": "Explosive", "pen": 5, "rof": { "single": false, "burst": 0, "full": 6 }, "range_m": 140, "qualities": ["Reliable", "Tearing"], "source": "src_dh2_within_p42" }, { "id": "godwyn_deaz_storm_bolter", "name": "Godwyn-De'az Storm Bolter", "class": "Basic", "group": "Bolt", "isMelee": false, "damage": "1d10+5", "sbMultiplier": 0, "damageType": "Explosive", "pen": 4, "rof": { "single": true, "burst": 2, "full": 4 }, "range_m": 80, "qualities": ["Reliable", "Storm", "Tearing"], "source": "src_dh2_within_p42" }, { "id": "cerberus_heavy_flamer", "name": "Cerberus Heavy Flamer", "class": "Heavy", "group": "Flame", "isMelee": false, "damage": "1d10+5", "sbMultiplier": 0, "damageType": "Energy", "pen": 3, "rof": { "single": true, "burst": 2, "full": 0 }, "range_m": 30, "qualities": ["Flame", "Reliable", "Spray"], "source": "src_dh2_within_p42" }, { "id": "gorgon_chemical_flamer", "name": "Gorgon Chemical Flamer", "class": "Basic", "group": "Flame", "isMelee": false, "damage": "1d10+4", "sbMultiplier": 0, "damageType": "Energy", "pen": 2, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 20, "qualities": ["Corrosive", "Felling (1)", "Flame", "Spray", "Toxic (2)"], "source": "src_dh2_within_p42" }, { "id": "hydra_flamer_array", "name": "Hydra Flamer Array", "class": "Basic", "group": "Flame", "isMelee": false, "damage": "1d10+4", "sbMultiplier": 0, "damageType": "Energy", "pen": 2, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 8, "qualities": ["Flame", "Proven (3)", "Spray"], "source": "src_dh2_within_p42" }, { "id": "arquebus", "name": "Arquebus", "class": "Basic", "group": "Low-Tech", "isMelee": false, "damage": "2d10", "sbMultiplier": 0, "damageType": "Impact", "pen": 2, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 45, "qualities": ["Concussive (1)", "Inaccurate", "Unreliable"], "source": "src_dh2_within_p42" }, { "id": "castigator_heavy_crossbow", "name": "Castigator Heavy Crossbow", "class": "Heavy", "group": "Low-Tech", "isMelee": false, "damage": "1d10+6", "sbMultiplier": 0, "damageType": "Impact", "pen": 1, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 70, "qualities": ["Concussive (2)", "Reliable"], "source": "src_dh2_within_p42" }, { "id": "deliverance_light_crossbow", "name": "Deliverance Light Crossbow", "class": "Pistol", "group": "Low-Tech", "isMelee": false, "damage": "1d10", "sbMultiplier": 0, "damageType": "Rending", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 15, "qualities": ["Primitive (7)"], "source": "src_dh2_within_p42" }, { "id": "drakes_claw", "name": "Drake's Claw", "class": "Heavy", "group": "Low-Tech", "isMelee": false, "damage": "1d10+2", "sbMultiplier": 0, "damageType": "Explosive", "pen": 2, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 200, "qualities": ["Blast (3)", "Crippling (1)", "Inaccurate", "Primitive (7)", "Tearing"], "source": "src_dh2_within_p42" }, { "id": "flintlock_pistol", "name": "Flintlock Pistol", "class": "Pistol", "group": "Low-Tech", "isMelee": false, "damage": "1d10+2", "sbMultiplier": 0, "damageType": "Impact", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 15, "qualities": ["Inaccurate", "Primitive (8)", "Unreliable"], "source": "src_dh2_within_p42" }, { "id": "longflame", "name": "Longflame", "class": "Heavy", "group": "Low-Tech", "isMelee": false, "damage": "1d10", "sbMultiplier": 0, "damageType": "Rending", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 200, "qualities": ["Blast (4)", "Flame", "Inaccurate", "Primitive (8)"], "source": "src_dh2_within_p42" }, { "id": "musket", "name": "Musket", "class": "Basic", "group": "Low-Tech", "isMelee": false, "damage": "1d10+3", "sbMultiplier": 0, "damageType": "Impact", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 30, "qualities": ["Inaccurate", "Primitive (8)", "Unreliable"], "source": "src_dh2_within_p42" }, { "id": "snapper_repeating_rifle", "name": "Snapper Repeating Rifle", "class": "Basic", "group": "Low-Tech", "isMelee": false, "damage": "1d10+3", "sbMultiplier": 0, "damageType": "Impact", "pen": 0, "rof": { "single": true, "burst": 2, "full": 0 }, "range_m": 50, "qualities": ["Inaccurate", "Overheats", "Primitive (8)", "Unreliable"], "source": "src_dh2_within_p42" }, { "id": "sentinel_plasma_rifle", "name": "Sentinel Plasma Rifle", "class": "Basic", "group": "Plasma", "isMelee": false, "damage": "1d10+5", "sbMultiplier": 0, "damageType": "Energy", "pen": 3, "rof": { "single": true, "burst": 5, "full": 10 }, "range_m": 120, "qualities": ["Reliable"], "source": "src_dh2_within_p42" }, { "id": "purgatus_crossbow", "name": "Purgatus Crossbow", "class": "Basic", "group": "Exotic", "isMelee": false, "damage": "1d10+5", "sbMultiplier": 0, "damageType": "Impact", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 50, "qualities": ["Reliable"], "source": "src_dh2_within_p42" }, { "id": "condemnor", "name": "Condemnor", "class": "Basic", "group": "Exotic", "isMelee": false, "damage": "1d10+4", "sbMultiplier": 0, "damageType": "Rending", "pen": 2, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 100, "qualities": ["Accurate", "Reliable"], "source": "src_dh2_within_p42" }, { "id": "psyk_out_grenade", "name": "Psyk-Out Grenade", "class": "Thrown", "group": "Grenade", "isMelee": false, "damage": "1d10", "sbMultiplier": 0, "damageType": "Explosive", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": "SBx3", "qualities": ["Blast (3)", "Smoke (3)"], "source": "src_dh2_within_p44" }, { "id": "rad_grenade", "name": "Rad Grenade", "class": "Thrown", "group": "Grenade", "isMelee": false, "damage": "1d10", "sbMultiplier": 0, "damageType": "Energy", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": "SBx3", "qualities": ["Blast (2)"], "source": "src_dh2_within_p44" }, { "id": "tears_of_the_emperor", "name": "Tears of the Emperor", "class": "Thrown", "group": "Grenade", "isMelee": false, "damage": "1d10", "sbMultiplier": 0, "damageType": "Explosive", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": "SBx3", "qualities": ["Blast (2)", "Sanctified"], "source": "src_dh2_within_p44" }, { "id": "whitefire_grenade", "name": "Whitefire Grenade", "class": "Thrown", "group": "Grenade", "isMelee": false, "damage": "1d10+4", "sbMultiplier": 0, "damageType": "Explosive", "pen": 3, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": "SBx3", "qualities": ["Blast (3)", "Corrosive", "Flame", "Smoke (5)", "Toxic (2)"], "source": "src_dh2_within_p44" }, { "id": "brazier_of_holy_fire", "name": "Brazier of Holy Fire", "class": "Melee", "group": "Flame", "isMelee": true, "damage": "1d10+5", "sbMultiplier": 0, "damageType": "Energy", "pen": 3, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Flame", "Unbalanced"], "source": "src_dh2_within_p46" }, { "id": "fire_gauntlets", "name": "Fire Gauntlets", "class": "Melee", "group": "Flame", "isMelee": true, "damage": "1d10", "sbMultiplier": 0, "damageType": "Impact", "pen": 2, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Flame", "Unbalanced"], "source": "src_dh2_within_p46" }, { "id": "axe_of_retribution", "name": "Axe of Retribution", "class": "Melee", "group": "Low-Tech", "isMelee": true, "damage": "2d10", "sbMultiplier": 0, "damageType": "Rending", "pen": 6, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Felling (2)", "Sanctified", "Two-Handed"], "source": "src_dh2_within_p46" }, { "id": "ablative_projector", "name": "Ablative Projector", "class": "Basic", "group": "Xenos-Lost", "isMelee": false, "damage": "1d10+8", "sbMultiplier": 0, "damageType": "Energy", "pen": 5, "rof": { "single": true, "burst": 2, "full": 0 }, "range_m": 100, "qualities": ["Reliable", "Vengeful (9)"], "source": "src_dh2_without_p50" }, { "id": "cascade_lance_melee", "name": "Cascade Lance (Melee)", "class": "Melee", "group": "Xenos-Lost", "isMelee": true, "damage": "1d10+6", "sbMultiplier": 0, "damageType": "Energy", "pen": 8, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Concussive (1)", "Power Field"], "source": "src_dh2_without_p50" }, { "id": "cascade_lance_ranged", "name": "Cascade Lance (Ranged)", "class": "Basic", "group": "Xenos-Lost", "isMelee": false, "damage": "1d10+12", "sbMultiplier": 0, "damageType": "Energy", "pen": 10, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 15, "qualities": ["Proven (5)", "Reliable"], "source": "src_dh2_without_p50" }, { "id": "concussion_beamer", "name": "Concussion Beamer", "class": "Pistol", "group": "Xenos-Lost", "isMelee": false, "damage": "2d10+5", "sbMultiplier": 0, "damageType": "Explosive", "pen": 4, "rof": { "single": true, "burst": 3, "full": 0 }, "range_m": 30, "qualities": ["Concussive (1)", "Reliable"], "source": "src_dh2_without_p50" }, { "id": "molecular_blade", "name": "Molecular Blade", "class": "Melee", "group": "Xenos-Lost", "isMelee": true, "damage": "1d10", "sbMultiplier": 0, "damageType": "Rending", "pen": 5, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Corrosive", "Razor Sharp", "Tearing"], "source": "src_dh2_without_p50" }, { "id": "resonance_arc", "name": "Resonance Arc", "class": "Basic", "group": "Xenos-Lost", "isMelee": false, "damage": "2d10+3", "sbMultiplier": 0, "damageType": "Energy", "pen": 3, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 75, "qualities": ["Shocking", "Reliable"], "source": "src_dh2_without_p50" }, { "id": "akvran_cutter", "name": "Akvran Cutter", "class": "Thrown", "group": "Xenos-Lost", "isMelee": false, "damage": "2d10", "sbMultiplier": 0, "damageType": "Energy", "pen": 6, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": "3xSB", "qualities": ["Blast (3)", "Concussive (3)", "Proven (4)"], "source": "src_dh2_without_p51" }, { "id": "guldaniri_bile_projector", "name": "Guldaniri Bile Projector", "class": "Basic", "group": "Xenos-Lost", "isMelee": false, "damage": "3d10", "sbMultiplier": 0, "damageType": "Energy", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 60, "qualities": ["Blast (2)", "Corrosive", "Toxic (2)"], "source": "src_dh2_without_p51" }, { "id": "havatian_ringblade_melee", "name": "Havatian Ringblade (Melee)", "class": "Melee", "group": "Xenos-Lost", "isMelee": true, "damage": "1d10+4", "sbMultiplier": 0, "damageType": "Rending", "pen": 3, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Razor Sharp"], "source": "src_dh2_without_p51" }, { "id": "psycannon", "name": "Psycannon", "class": "Heavy", "group": "Bolt", "isMelee": false, "damage": "2d10+5", "sbMultiplier": 0, "damageType": "Explosive", "pen": 5, "rof": { "single": false, "burst": 2, "full": 5 }, "range_m": 120, "qualities": ["Daemonbane", "Reliable", "Tearing"], "source": "src_dh2_beyond_p41" }, { "id": "incinerator", "name": "Incinerator", "class": "Basic", "group": "Flame", "isMelee": false, "damage": "1d10+6", "sbMultiplier": 0, "damageType": "Energy", "pen": 6, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 30, "qualities": ["Daemonbane", "Flame", "Spray"], "source": "src_dh2_beyond_p41" }, { "id": "hellrifle", "name": "Hellrifle", "class": "Basic", "group": "Exotic", "isMelee": false, "damage": "1d10+4", "sbMultiplier": 0, "damageType": "Rending", "pen": 4, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 300, "qualities": ["Felling (2)"], "source": "src_dh2_beyond_p41" }, { "id": "silverseine_launcher", "name": "Silverseine Launcher", "class": "Heavy", "group": "Exotic", "isMelee": false, "damage": "1d10", "sbMultiplier": 0, "damageType": "Impact", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 60, "qualities": ["Blast (4)", "Reliable", "Sanctified", "Snare (2)"], "source": "src_dh2_beyond_p41" }, { "id": "abyssal_charge", "name": "Abyssal Charge", "class": "Thrown", "group": "Grenade", "isMelee": false, "damage": "1d10+4", "sbMultiplier": 0, "damageType": "Explosive", "pen": 4, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": "SBx3", "qualities": ["Blast (3)", "Crippling (2)", "Tainted"], "source": "src_dh2_beyond_p41" }, { "id": "argent_globe", "name": "Argent Globe", "class": "Thrown", "group": "Grenade", "isMelee": false, "damage": "2d10", "sbMultiplier": 0, "damageType": "Explosive", "pen": 2, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": "SBx3", "qualities": ["Blast (3)", "Crippling (3)\u2020", "Sanctified"], "source": "src_dh2_beyond_p41" }, { "id": "ironfaith_incense_grenade", "name": '"Ironfaith" Incense Grenade', "class": "Thrown", "group": "Grenade", "isMelee": false, "damage": "1d10", "sbMultiplier": 0, "damageType": "Explosive", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": "SBx3", "qualities": ["Daemonbane", "Sanctified", "Smoke (3)"], "source": "src_dh2_beyond_p41" }, { "id": "animus_hammer", "name": "Animus Hammer", "class": "Melee", "group": "Force", "isMelee": true, "damage": "2d10+10", "sbMultiplier": 0, "damageType": "Energy", "pen": 4, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Daemonbane", "Force", "Power Field", "Unwieldy"], "source": "src_dh2_beyond_p42" }, { "id": "force_hammer", "name": "Force Hammer", "class": "Melee", "group": "Force", "isMelee": true, "damage": "2d10", "sbMultiplier": 0, "damageType": "Rending", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Force", "Unbalanced"], "source": "src_dh2_beyond_p42" }, { "id": "nemesis_hammer", "name": "Nemesis Hammer", "class": "Melee", "group": "Force", "isMelee": true, "damage": "2d10+1", "sbMultiplier": 0, "damageType": "Energy", "pen": 8, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Daemonbane", "Force", "Power Field", "Unwieldy"], "source": "src_dh2_beyond_p42" }, { "id": "desoleum_power_blade", "name": "Desoleum Power Blade", "class": "Melee", "group": "Power", "isMelee": true, "damage": "1d10+3", "sbMultiplier": 0, "damageType": "Energy", "pen": 5, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Power Field"], "source": "src_dh2_without_p43" }, { "id": "digi_weapon", "name": "Digi-Weapon", "class": "Pistol", "group": "Exotic", "isMelee": false, "damage": "1d10+2", "sbMultiplier": 0, "damageType": "Energy", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 3, "qualities": ["Reliable"], "source": "src_dh2_without_p45" }, { "id": "firesprite_needler", "name": "Firesprite Needler", "class": "Pistol", "group": "Exotic", "isMelee": false, "damage": "1d10+2", "sbMultiplier": 0, "damageType": "Rending", "pen": 2, "rof": { "single": false, "burst": 4, "full": 8 }, "range_m": 30, "qualities": ["Inaccurate", "Toxic (2)"], "source": "src_dh2_without_p45" }, { "id": "ghostblade", "name": "Ghostblade", "class": "Melee", "group": "Power", "isMelee": true, "damage": "1d10+5", "sbMultiplier": 0, "damageType": "Energy", "pen": 6, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Felling (4)", "Razor Sharp", "Overheats"], "source": "src_dh2_without_p45" }, { "id": "graviton_grenade", "name": "Graviton Grenade", "class": "Thrown", "group": "Exotic", "isMelee": false, "damage": "1d10+7", "sbMultiplier": 0, "damageType": "Impact", "pen": 7, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Blast (3)", "Concussive (3)", "Graviton"], "source": "src_dh2_without_p45" }, { "id": "graviton_hammer", "name": "Graviton Hammer", "class": "Melee", "group": "Power", "isMelee": true, "damage": "2d10+5", "sbMultiplier": 0, "damageType": "Impact", "pen": 7, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Concussive (3)", "Graviton"], "source": "src_dh2_without_p45" }, { "id": "integration_cannon", "name": "Integration Cannon", "class": "Heavy", "group": "Exotic", "isMelee": false, "damage": "4d10+4", "sbMultiplier": 0, "damageType": "Impact", "pen": 8, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 100, "qualities": ["Blast (5)", "Concussive (0)", "Inaccurate"], "source": "src_dh2_without_p45" }, { "id": "silver_shield_dh24", "name": "Silver Shield", "class": "Melee", "group": "Low-Tech", "isMelee": true, "damage": "1d5+1", "sbMultiplier": 0, "damageType": "Impact", "pen": 1, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Defensive"], "source": "src_dh2_without_p45" }, { "id": "agoniser", "name": "Agoniser", "class": "Melee", "group": "Power", "isMelee": true, "damage": "1d10+3", "sbMultiplier": 0, "damageType": "Energy", "pen": 6, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 3, "qualities": ["Flexible", "Power Field", "Tearing", "Shocking"], "source": "src_dh2_without_p47" }, { "id": "eldar_plasma_grenade", "name": "Eldar Plasma Grenade", "class": "Thrown", "group": "Plasma", "isMelee": false, "damage": "1d10+8", "sbMultiplier": 0, "damageType": "Energy", "pen": 8, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Blast (4)", "Shocking"], "source": "src_dh2_without_p47" }, { "id": "eldar_power_sword", "name": "Eldar Power Sword", "class": "Melee", "group": "Power", "isMelee": true, "damage": "1d10+5", "sbMultiplier": 0, "damageType": "Energy", "pen": 4, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Balanced", "Power Field"], "source": "src_dh2_without_p47" }, { "id": "harlequins_kiss", "name": "Harlequin's Kiss", "class": "Melee", "group": "Exotic", "isMelee": true, "damage": "1d10+8", "sbMultiplier": 0, "damageType": "Rending", "pen": 10, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Felling (4)", "Tearing"], "source": "src_dh2_without_p47" }, { "id": "shardcarbine", "name": "Shardcarbine", "class": "Basic", "group": "Exotic", "isMelee": false, "damage": "1d10+2", "sbMultiplier": 0, "damageType": "Rending", "pen": 3, "rof": { "single": true, "burst": 3, "full": 5 }, "range_m": 60, "qualities": ["Storm", "Toxic (1)"], "source": "src_dh2_without_p47" }, { "id": "shuriken_cannon", "name": "Shuriken Cannon", "class": "Heavy", "group": "Exotic", "isMelee": false, "damage": "1d10+6", "sbMultiplier": 0, "damageType": "Rending", "pen": 4, "rof": { "single": false, "burst": 0, "full": 10 }, "range_m": 60, "qualities": ["Razor Sharp", "Reliable"], "source": "src_dh2_without_p47" }, { "id": "shuriken_catapult", "name": "Shuriken Catapult", "class": "Basic", "group": "Exotic", "isMelee": false, "damage": "1d10+4", "sbMultiplier": 0, "damageType": "Rending", "pen": 3, "rof": { "single": true, "burst": 3, "full": 10 }, "range_m": 80, "qualities": ["Razor Sharp", "Reliable"], "source": "src_dh2_without_p47" }, { "id": "shuriken_pistol", "name": "Shuriken Pistol", "class": "Pistol", "group": "Exotic", "isMelee": false, "damage": "1d10+4", "sbMultiplier": 0, "damageType": "Rending", "pen": 3, "rof": { "single": true, "burst": 3, "full": 0 }, "range_m": 30, "qualities": ["Razor Sharp", "Reliable"], "source": "src_dh2_without_p47" }, { "id": "splinter_cannon", "name": "Splinter Cannon", "class": "Heavy", "group": "Exotic", "isMelee": false, "damage": "1d10+5", "sbMultiplier": 0, "damageType": "Rending", "pen": 4, "rof": { "single": false, "burst": 0, "full": 10 }, "range_m": 110, "qualities": ["Tearing", "Toxic (4)"], "source": "src_dh2_without_p47" }, { "id": "splinter_pistol", "name": "Splinter Pistol", "class": "Pistol", "group": "Exotic", "isMelee": false, "damage": "1d10+2", "sbMultiplier": 0, "damageType": "Rending", "pen": 3, "rof": { "single": true, "burst": 3, "full": 0 }, "range_m": 30, "qualities": ["Toxic (1)"], "source": "src_dh2_without_p47" }, { "id": "splinter_rifle", "name": "Splinter Rifle", "class": "Basic", "group": "Exotic", "isMelee": false, "damage": "1d10+2", "sbMultiplier": 0, "damageType": "Rending", "pen": 3, "rof": { "single": true, "burst": 3, "full": 5 }, "range_m": 80, "qualities": ["Toxic (2)"], "source": "src_dh2_without_p47" }, { "id": "big_choppa", "name": "Big Choppa", "class": "Melee", "group": "Low-Tech", "isMelee": true, "damage": "2d10", "sbMultiplier": 0, "damageType": "Rending", "pen": 2, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Tearing", "Unbalanced"], "source": "src_dh2_without_p48" }, { "id": "big_shoota", "name": "Big Shoota", "class": "Basic", "group": "SP", "isMelee": false, "damage": "1d10+6", "sbMultiplier": 0, "damageType": "Impact", "pen": 2, "rof": { "single": false, "burst": 0, "full": 10 }, "range_m": 120, "qualities": ["Inaccurate", "Unreliable\u2020"], "source": "src_dh2_without_p48" }, { "id": "burna_melee", "name": "Burna (Melee)", "class": "Melee", "group": "Power", "isMelee": true, "damage": "1d10+5", "sbMultiplier": 0, "damageType": "Energy", "pen": 5, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Power Field", "Unwieldy"], "source": "src_dh2_without_p48" }, { "id": "burna_ranged", "name": "Burna (Ranged)", "class": "Basic", "group": "Flame", "isMelee": false, "damage": "1d10+4", "sbMultiplier": 0, "damageType": "Energy", "pen": 2, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 20, "qualities": ["Flame", "Spray", "Unreliable\u2020"], "source": "src_dh2_without_p48" }, { "id": "choppa", "name": "Choppa", "class": "Melee", "group": "Low-Tech", "isMelee": true, "damage": "1d10+1", "sbMultiplier": 0, "damageType": "Rending", "pen": 2, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Unbalanced"], "source": "src_dh2_without_p48" }, { "id": "rokkit_launcha", "name": "Rokkit Launcha", "class": "Basic", "group": "Launcher", "isMelee": false, "damage": "2d10+5", "sbMultiplier": 0, "damageType": "Explosive", "pen": 6, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 150, "qualities": ["Blast (2)", "Inaccurate", "Unreliable\u2020"], "source": "src_dh2_without_p48" }, { "id": "shoota", "name": "Shoota", "class": "Basic", "group": "SP", "isMelee": false, "damage": "1d10+4", "sbMultiplier": 0, "damageType": "Impact", "pen": 0, "rof": { "single": true, "burst": 3, "full": 0 }, "range_m": 60, "qualities": ["Inaccurate", "Unreliable\u2020"], "source": "src_dh2_without_p48" }, { "id": "slugga", "name": "Slugga", "class": "Pistol", "group": "SP", "isMelee": false, "damage": "1d10+4", "sbMultiplier": 0, "damageType": "Impact", "pen": 0, "rof": { "single": true, "burst": 3, "full": 0 }, "range_m": 20, "qualities": ["Inaccurate", "Unreliable\u2020"], "source": "src_dh2_without_p48" }, { "id": "stikkbomb", "name": "Stikkbomb", "class": "Thrown", "group": "Launcher", "isMelee": false, "damage": "2d10+5", "sbMultiplier": 0, "damageType": "Explosive", "pen": 2, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Blast (2)", "Unreliable\u2020"], "source": "src_dh2_without_p48" }, { "id": "pulse_carbine", "name": "Pulse Carbine", "class": "Basic", "group": "Exotic", "isMelee": false, "damage": "2d10+2", "sbMultiplier": 0, "damageType": "Energy", "pen": 4, "rof": { "single": true, "burst": 0, "full": 3 }, "range_m": 60, "qualities": [], "source": "src_dh2_without_p50" }, { "id": "pulse_pistol", "name": "Pulse Pistol", "class": "Pistol", "group": "Exotic", "isMelee": false, "damage": "2d10+2", "sbMultiplier": 0, "damageType": "Energy", "pen": 4, "rof": { "single": true, "burst": 2, "full": 0 }, "range_m": 40, "qualities": [], "source": "src_dh2_without_p50" }, { "id": "pulse_rifle", "name": "Pulse Rifle", "class": "Basic", "group": "Exotic", "isMelee": false, "damage": "2d10+3", "sbMultiplier": 0, "damageType": "Energy", "pen": 4, "rof": { "single": true, "burst": 2, "full": 4 }, "range_m": 150, "qualities": [], "source": "src_dh2_without_p50" }, { "id": "havatian_ringblade_ranged", "name": "Havatian Ringblade (Ranged)", "class": "Thrown", "group": "Exotic", "isMelee": false, "damage": "1d10+6", "sbMultiplier": 0, "damageType": "Explosive", "pen": 6, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Blast (2)", "Corrosive"], "source": "src_dh2_without_p52" }, { "id": "kyaire_riveblade_grenade", "name": "Kyaire Riveblade Grenade", "class": "Thrown", "group": "Exotic", "isMelee": false, "damage": "1d10+6", "sbMultiplier": 0, "damageType": "Rending", "pen": 10, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Razor Sharp"], "source": "src_dh2_without_p52" }, { "id": "neural_catalyser", "name": "Neural Catalyser", "class": "Pistol", "group": "Exotic", "isMelee": false, "damage": "2d10", "sbMultiplier": 0, "damageType": "Explosive", "pen": 0, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": 35, "qualities": ["Concussive (3)", "Overheats"], "source": "src_dh2_without_p53" }, { "id": "talonblade", "name": "Talonblade", "class": "Melee", "group": "Low-Tech", "isMelee": true, "damage": "1d10+3", "sbMultiplier": 0, "damageType": "Rending", "pen": 4, "rof": { "single": true, "burst": 0, "full": 0 }, "range_m": null, "qualities": ["Razor Sharp", "Tearing"], "source": "src_dh2_without_p53" }, { "id": "xenarch_death_arc", "name": "Xenarch Death-Arc", "class": "Basic", "group": "Exotic", "isMelee": false, "damage": "1d10+3", "sbMultiplier": 0, "damageType": "Energy", "pen": 0, "rof": { "single": true, "burst": 3, "full": 6 }, "range_m": 100, "qualities": ["Inaccurate", "Shocking"], "source": "src_dh2_without_p53" }] };

  // api/lib/rules/index.mjs
  var readRule = (name) => ruleSources[name];
  var qualitiesSrc = readRule("weapon-qualities.dsl");
  var talentsSrc = readRule("talents.dsl");
  var traitsSrc = readRule("traits.dsl");
  var conditionsSrc = readRule("conditions.dsl");
  var circumstancesSrc = readRule("circumstances.dsl");
  var configurationsSrc = readRule("configurations.dsl");
  var mechanicsSrc = readRule("mechanics.dsl");
  var rollTablesSrc = readRule("roll-tables.dsl");
  var specListsSrc = readRule("spec-lists.dsl");
  var actionsSrc = readRule("actions.dsl");
  var psychicSrc = readRule("psychic.dsl");
  registerActions(compileActions(actionsSrc));
  var availableActionNames = availableActions();
  var weaponQualityEffects = compile(qualitiesSrc);
  var talentEffects = compile(talentsSrc);
  var traitEffects = compile(traitsSrc);
  var conditionEffects = compile(conditionsSrc);
  var circumstanceEffects = compile(circumstancesSrc);
  var configurationEffects = compile(configurationsSrc);
  var mechanicEffects = compile(mechanicsSrc);
  var actionRuleEffects = compile(actionsSrc);
  var psychicEffects = compile(psychicSrc);
  var rollTables = compileTables(rollTablesSrc);
  var specLists = compileSpecLists(specListsSrc);
  var availableTables = rollTables.map((t) => ({ name: t.name, die: `${t.die.count}d${t.die.sides}`, rows: t.rows.length }));
  var availableQualities = referencedNames(
    [qualitiesSrc, talentsSrc, traitsSrc, conditionsSrc, circumstancesSrc, configurationsSrc, mechanicsSrc, psychicSrc].join("\n\n")
  ).qualities;
  var availableTalents = referencedNames([talentsSrc, actionsSrc, psychicSrc].join("\n\n")).talents;
  var availableTraits = referencedNames(traitsSrc).traits;
  var availableConditions = referencedNames([conditionsSrc, psychicSrc].join("\n\n")).conditions;
  var availableCircumstances = referencedNames(circumstancesSrc).circumstances;
  var availableConfigurations = referencedNames([configurationsSrc, psychicSrc].join("\n\n")).configurations;
  var availableValued = valuedNames(
    [qualitiesSrc, talentsSrc, traitsSrc, conditionsSrc, circumstancesSrc, configurationsSrc, mechanicsSrc, psychicSrc].join("\n\n")
  );
  var withInfo = (entry, src) => ({ ...entry, source: src, ...programInfo(src) });
  var builtinSources = [
    withInfo({ category: "Weapon qualities", file: "weapon-qualities.dsl" }, qualitiesSrc),
    withInfo({ category: "Talents", file: "talents.dsl" }, talentsSrc),
    withInfo({ category: "Traits", file: "traits.dsl" }, traitsSrc),
    withInfo({ category: "Conditions", file: "conditions.dsl" }, conditionsSrc),
    withInfo({ category: "Circumstances", file: "circumstances.dsl" }, circumstancesSrc),
    withInfo({ category: "Configurations", file: "configurations.dsl" }, configurationsSrc),
    withInfo({ category: "Mechanical", file: "mechanics.dsl" }, mechanicsSrc),
    withInfo({ category: "Actions", file: "actions.dsl" }, actionsSrc),
    withInfo({ category: "Roll tables", file: "roll-tables.dsl" }, rollTablesSrc),
    withInfo({ category: "Psychic", file: "psychic.dsl" }, psychicSrc)
  ];
  var KIND_GROUP = {
    quality: "Weapon qualities",
    talent: "Talents",
    trait: "Traits",
    circumstance: "Circumstances",
    condition: "Conditions",
    action: "Actions",
    configuration: "Configurations",
    mechanic: "Mechanical",
    miscellaneous: "Miscellaneous"
  };
  var GROUP_ORDER = [
    "Weapon qualities",
    "Talents",
    "Traits",
    "Circumstances",
    "Conditions",
    "Actions",
    "Configurations",
    "Mechanical",
    "Miscellaneous"
  ];
  var builtinRules = (() => {
    const all = [...weaponQualityEffects, ...talentEffects, ...traitEffects, ...conditionEffects, ...circumstanceEffects, ...configurationEffects, ...mechanicEffects, ...actionRuleEffects, ...psychicEffects];
    const seen = /* @__PURE__ */ new Set();
    const out = [];
    for (const e of all) {
      if (seen.has(e.ruleId)) continue;
      seen.add(e.ruleId);
      out.push({
        id: e.ruleId,
        name: e.name,
        kind: e.source,
        checkpoint: e.checkpoint,
        category: KIND_GROUP[e.source] ?? "Other",
        // provenance (Stage 0)
        qualifiedId: e.qualifiedId ?? e.ruleId,
        page: e.page ?? null,
        package: e.package ?? null,
        system: e.system ?? null,
        sourceBook: e.sourceBook ?? null
      });
    }
    out.sort((a, b) => GROUP_ORDER.indexOf(a.category) - GROUP_ORDER.indexOf(b.category));
    return out;
  })();
  var FIRING_MODES = availableConfigurations;
  function buildDefaultRegistry() {
    return new Registry().addAll(combatActionEffects).addAll(qualityConflictEffects).addAll(weaponQualityEffects).addAll(talentEffects).addAll(traitEffects).addAll(conditionEffects).addAll(circumstanceEffects).addAll(configurationEffects).addAll(mechanicEffects).addAll(psychicEffects).addTables(rollTables);
  }
  function buildRegistry(customRules, disabledIds = []) {
    const disabled = new Set(disabledIds);
    const custom = customRules && String(customRules).trim() ? compile(customRules) : [];
    if (customRules) compileActions(customRules);
    const replaced = new Set(custom.flatMap((e) => e.replaces ?? []));
    const keep = (effects) => effects.filter((e) => !disabled.has(e.ruleId) && !disabled.has(e.id) && !replaced.has(e.qualifiedId) && !replaced.has(e.ruleId));
    const registry = new Registry().addAll(combatActionEffects).addAll(qualityConflictEffects).addAll(keep(weaponQualityEffects)).addAll(keep(talentEffects)).addAll(keep(traitEffects)).addAll(keep(conditionEffects)).addAll(keep(circumstanceEffects)).addAll(keep(configurationEffects)).addAll(keep(mechanicEffects)).addAll(keep(actionRuleEffects)).addAll(keep(psychicEffects)).addTables(rollTables);
    if (custom.length) {
      registry.addAll(custom);
      registry.addTables(compileTables(customRules));
    }
    return registry;
  }
  var defaultRegistry = buildDefaultRegistry();

  // api/lib/rules/psychic-strength.mjs
  var PSYKER_CLASSES = Object.freeze({
    bound: { label: "Bound (sanctioned psykers, Astropaths, Librarians, sorcerers)", maxPush: 2, note: "Phenomena on doubles; pushing (up to +2) triggers Phenomena on anything but doubles." },
    unbound: { label: "Unbound (wyrds, unsanctioned psykers, mortal sorcerers)", maxPush: 4, note: "+10 to Phenomena on doubles; pushing (up to +4) rolls Phenomena at +5 per point added." },
    daemonic: { label: "Daemonic (psychic Daemons, Daemonhosts, Daemon Princes)", maxPush: 3, note: "+10 to Phenomena; pushing (up to +3) at +10 per point; unaffected unless the result is Perils of the Warp." }
  });
  var maxPushFor = (cls) => PSYKER_CLASSES[String(cls ?? "").toLowerCase()]?.maxPush ?? 0;
  var psykerClassList = () => Object.entries(PSYKER_CLASSES).map(([id, c]) => ({ id, ...c }));
  var PSYCHIC_ATTACK_MODES = Object.freeze({
    bolt: { label: "Psychic Bolt", hits: () => 1, note: "one hit; Dodged like a ranged attack" },
    barrage: { label: "Psychic Barrage", hits: (dos, pr) => Math.min(pr, 1 + Math.floor(Math.max(0, dos - 1) / 2)), note: "one hit + one per two extra DoS, max the effective psy rating; first hit on the chosen target, the rest within 2 m" },
    storm: { label: "Psychic Storm", hits: (dos, pr) => Math.min(pr, dos), note: "one hit per DoS, max the effective psy rating; Dodged like auto-fire" },
    blast: { label: "Psychic Blast", hits: () => null, note: "every target within the radius is hit; Dodged like an area-effect attack" }
  });
  function psychicHits(mode, success, dos, effectivePsyRating) {
    const m = PSYCHIC_ATTACK_MODES[String(mode ?? "").toLowerCase()];
    if (!m) return void 0;
    if (!success) return 0;
    return m.hits(dos, Math.max(1, effectivePsyRating));
  }

  // api/lib/engine.mjs
  function rollTest({ target = 0, modifiers = {}, label = "test", unnatural = 0, system = "dh2" }, rng = Math.random, forcedRoll = null) {
    const policy = policyFor(system);
    const cap = policy.modifierCap;
    let modifierTotal2 = Object.values(modifiers).reduce((a, b) => a + (Number(b) || 0), 0);
    if (modifierTotal2 > cap) modifierTotal2 = cap;
    if (modifierTotal2 < -cap) modifierTotal2 = -cap;
    const modifiedTarget = Number(target) + modifierTotal2;
    const roll = forcedRoll ?? d(100, rng, label);
    const success = roll === 1 || roll <= modifiedTarget && roll !== 100;
    const unnaturalValue = Number(unnatural) || 0;
    const bonusDos = success && unnaturalValue > 0 && policy.unnaturalDos ? Math.ceil(unnaturalValue / 2) : 0;
    return {
      roll,
      target: Number(target),
      modifiers,
      modifierTotal: modifierTotal2,
      modifiedTarget,
      success,
      dos: success ? policy.degrees(modifiedTarget, roll, true) + bonusDos : 0,
      dof: success ? 0 : policy.degrees(modifiedTarget, roll, false),
      system: policy.system,
      unnatural: unnaturalValue,
      bonusDos,
      autoFailure: roll === 100,
      autoSuccess: roll === 1
    };
  }
  function resolveTest(input, rng = Math.random, registry = defaultRegistry) {
    const ctx = new RollContext({
      input,
      action: "Test",
      testName: input.testName ?? "",
      isMelee: false,
      rangeBand: "",
      aimValue: 0,
      rng,
      qualities: [],
      craftsmanship: "Common",
      talents: canonList(input.talents),
      traits: canonList(input.traits),
      statuses: input.conditions ?? input.statuses ?? [],
      circumstances: input.circumstances ?? [],
      combat: { dualWielding: false, firingOffhand: false, firingBoth: false },
      modifiers: { ...input.modifiers ?? {} },
      // the tested character's psy rating (a psyker RESISTING a power reads it
      // through psy_rating — Bastion of Iron Will's 5 × PR, p.121)
      psyRating: Number(input.psyRating) || 0,
      // `foe` = the creature the test is ABOUT (the Fear source, the grappler),
      // exposed through the target.* scope so target-scoped rules (the Fear
      // trait) can read its traits. input.target stays the TEST TARGET NUMBER.
      target: input.foe && typeof input.foe === "object" ? { ...input.foe, traits: canonList(input.foe.traits) } : null,
      effects: []
    });
    runCheckpoint(registry, CHECKPOINTS.TEST_MODIFIERS, ctx);
    const test = rollTest({
      target: input.target ?? 0,
      modifiers: ctx.modifiers,
      label: input.label ?? (input.testName ? `${input.testName} test` : "test"),
      system: input.system,
      unnatural: input.unnatural ?? 0
    }, rng);
    ctx.test = test;
    ctx.success = test.success;
    runCheckpoint(registry, CHECKPOINTS.TEST_POST_ROLL, ctx);
    return { ...test, success: ctx.success, testName: ctx.testName, effects: ctx.effects, log: ctx.log };
  }
  var isDoubles = (roll) => roll >= 10 && Math.floor(roll / 10) % 10 === roll % 10;
  function resolveFocusPower(input, rng = Math.random, registry = defaultRegistry) {
    const base = Number(input.psyRating) || 0;
    if (base < 1) throw new Error("a Focus Power test needs a psy rating of at least 1 (psyRating) \u2014 p.194");
    const cls = String(input.psykerClass ?? "bound").toLowerCase();
    if (!PSYKER_CLASSES[cls]) throw new Error(`Unknown psyker class '${input.psykerClass}' (${Object.keys(PSYKER_CLASSES).join(", ")})`);
    const cap = maxPushFor(cls);
    const effective = input.effectivePsyRating == null ? base : Number(input.effectivePsyRating);
    if (!Number.isInteger(effective) || effective < 1) throw new Error("effectivePsyRating must be at least 1 (p.194)");
    const push = Math.max(0, effective - base);
    if (push > cap) throw new Error(`effective psy rating ${effective} exceeds the ${cls} push cap of base + ${cap} (Table 6\u20131, p.195)`);
    const power = {
      name: String(input.power?.name ?? "Psychic Power"),
      difficulty: Number(input.power?.difficulty) || 0,
      opposed: !!input.power?.opposed,
      noPhenomena: !!input.power?.noPhenomena,
      attackMode: input.power?.attackMode ? String(input.power.attackMode).toLowerCase() : null
    };
    if (power.attackMode && !PSYCHIC_ATTACK_MODES[power.attackMode]) {
      throw new Error(`Unknown attackMode '${input.power.attackMode}' (${Object.keys(PSYCHIC_ATTACK_MODES).join(", ")})`);
    }
    const sustained = Math.max(0, Number(input.sustained) || 0);
    const characteristics = input.characteristics ?? {};
    const target = input.target != null ? Number(input.target) : Number(characteristics.wp) || 0;
    const modifiers = { ...input.modifiers ?? {} };
    if (power.difficulty) modifiers.difficulty = power.difficulty;
    if (effective !== base) modifiers["psy rating"] = (base - effective) * 10;
    const ctx = new RollContext({
      input,
      characteristics,
      action: "Focus Power",
      testName: "Focus Power",
      isMelee: false,
      rangeBand: "",
      aimValue: 0,
      rng,
      qualities: [],
      craftsmanship: "Common",
      talents: canonList(input.talents),
      traits: canonList(input.traits),
      statuses: input.conditions ?? input.statuses ?? [],
      circumstances: input.circumstances ?? [],
      configs: input.configs ?? input.firingModes ?? [],
      firingModes: input.configs ?? input.firingModes ?? [],
      combat: { dualWielding: false, firingOffhand: false, firingBoth: false },
      modifiers,
      effects: [],
      target: null,
      targetEffects: { tests: [], statuses: [], armour: [] },
      // psyker facts (vocabulary.mjs power.* block)
      psyRating: base,
      push,
      psykerClass: cls,
      sustained,
      powerName: power.name,
      // sustaining ≥2 powers reduces the effective rating of each by the count (p.198)
      finalPsyRating: sustained >= 2 ? Math.max(1, effective - sustained) : effective,
      phenomenaModifier: 0,
      perilsModifier: 0,
      riderDice: 0,
      damageType: "Energy"
    });
    runCheckpoint(registry, CHECKPOINTS.POWER_MODIFIERS, ctx);
    const test = rollTest({ target, modifiers: ctx.modifiers, label: "Focus Power", unnatural: input.unnatural ?? 0, system: input.system }, rng);
    test.doubles = isDoubles(test.roll);
    ctx.test = test;
    ctx.success = test.success;
    ctx.doubles = test.doubles;
    let opposed = null;
    if (power.opposed) {
      const o = input.opposed ?? {};
      const oMods = { ...o.modifiers ?? {} };
      const oPr = Number(o.psyRating) || 0;
      if (oPr) oMods["psy rating x2"] = oPr * 2;
      const resist = resolveTest({
        target: o.target != null ? Number(o.target) : Number(o.characteristics?.wp) || 0,
        testName: "Psychic Powers",
        modifiers: oMods,
        unnatural: o.unnatural ?? 0,
        talents: o.talents,
        traits: o.traits,
        conditions: o.conditions,
        circumstances: o.circumstances,
        psyRating: oPr,
        label: "resist (Willpower)",
        system: input.system
      }, rng, registry);
      const won = test.success && test.dos > resist.dos;
      opposed = { name: o.name ?? "target", test: resist, won, margin: test.success ? test.dos - resist.dos : null };
      ctx.opposedWon = won;
      ctx.opposedDos = resist.dos;
    }
    if (power.noPhenomena) {
      ctx.phenomenaTriggered = false;
      ctx.phenomenaReason = "this test cannot generate Psychic Phenomena";
    } else if (push > 0) {
      ctx.phenomenaTriggered = !test.doubles;
      ctx.phenomenaReason = test.doubles ? `pushing +${push} \u2014 doubles (${test.roll}) do NOT trigger Phenomena (p.194)` : `pushing +${push} \u2014 any roll but doubles triggers Psychic Phenomena (p.194)`;
    } else {
      ctx.phenomenaTriggered = test.doubles;
      ctx.phenomenaReason = test.doubles ? `doubles (${test.roll}) trigger Psychic Phenomena (p.194)` : "no doubles \u2014 no Phenomena";
    }
    runCheckpoint(registry, CHECKPOINTS.POWER_POST_ROLL, ctx);
    if (ctx.phenomenaCancelledBy) ctx.phenomenaReason = `Psychic Phenomena ignored \u2014 ${ctx.phenomenaCancelledBy}`;
    let phenomena = { triggered: false, reason: ctx.phenomenaReason };
    let perils = null;
    if (ctx.phenomenaTriggered) {
      const table = registry.table("Psychic Phenomena");
      if (!table) throw new Error('roll_table "Psychic Phenomena" is not loaded');
      const first = resolveTable(table, rng, ctx.phenomenaModifier);
      const rolls = [first.roll];
      let result = first;
      ctx.phenomenaRoll = first.roll;
      ctx.phenomenaText = first.text;
      runCheckpoint(registry, CHECKPOINTS.POWER_PHENOMENA, ctx);
      if (ctx.rerollPhenomena) {
        const second = resolveTable(table, rng, ctx.phenomenaModifier);
        rolls.push(second.roll);
        if (second.roll < first.roll) result = second;
        ctx.phenomenaRoll = result.roll;
      }
      phenomena = {
        triggered: true,
        reason: ctx.phenomenaReason,
        roll: result.roll,
        natural: result.roll - result.modifier,
        modifier: result.modifier,
        text: result.text,
        statuses: result.statuses,
        rolls,
        ...rolls.length > 1 ? { chosen: "lower result kept \u2014 the player may choose either" } : {}
      };
      if (result.roll >= 75) {
        const perilsTable = registry.table("Perils of the Warp");
        if (!perilsTable) throw new Error('roll_table "Perils of the Warp" is not loaded');
        const p = resolveTable(perilsTable, rng, ctx.perilsModifier);
        ctx.perilsRoll = p.roll;
        ctx.perilsText = p.text;
        runCheckpoint(registry, CHECKPOINTS.POWER_PERILS, ctx);
        perils = { roll: p.roll, natural: p.roll - p.modifier, modifier: p.modifier, text: p.text, statuses: p.statuses };
      }
    }
    let hits = null;
    if (power.attackMode) {
      hits = psychicHits(power.attackMode, ctx.success, test.dos, ctx.finalPsyRating);
      const mode = PSYCHIC_ATTACK_MODES[power.attackMode];
      ctx.effects.push({ name: mode.label, effect: hits === null ? mode.note : ctx.success ? `${hits} hit${hits === 1 ? "" : "s"} \u2014 ${mode.note}` : "the power fails to manifest \u2014 no hits" });
    }
    runCheckpoint(registry, CHECKPOINTS.POWER_EFFECT, ctx);
    let rider = null;
    if (ctx.riderDice > 0) {
      const dice = [];
      for (let i = 0; i < ctx.riderDice; i++) dice.push(d(10, rng, `rider damage die ${i + 1}`));
      rider = { dice, total: dice.reduce((a, b) => a + b, 0), damageType: ctx.damageType ?? "Energy", ignoresArmour: true, ignoresToughness: true };
    }
    return {
      power,
      psy: { base, effective, push, pushing: push > 0, class: cls, cap, final: ctx.finalPsyRating, sustained },
      test,
      success: ctx.success,
      dos: ctx.success ? test.dos : 0,
      dof: test.dof,
      modifiers: ctx.modifiers,
      opposed,
      phenomena,
      perils,
      hits,
      rider,
      declaredDamage: ctx.declaredDamage ?? [],
      effects: ctx.effects,
      log: ctx.log
    };
  }
  function rollDamage(opts, rng = Math.random, registry = defaultRegistry) {
    const {
      formula,
      qualities = [],
      sbTimes = 0,
      strengthBonus = 0,
      dos = 1,
      action = "Standard Attack",
      location = "Body",
      damageType = "Impact",
      rangeBand = "Normal Range",
      // so range-gated damage rules (e.g. Scatter) can read `range`
      // Character-side facts so talent/trait/status rules can gate at the
      // per-hit damage checkpoints (e.g. Brutal Charge at DAMAGE_MODS, or
      // Accurate which requires aiming).
      talents = [],
      traits = [],
      statuses = [],
      firingModes = [],
      configs = [],
      isMelee = false,
      aimValue = 0,
      craftsmanship = "Common",
      targetArmour = 0,
      // the target's AP at the struck location, for Graviton (+damage = armour)
      target = null,
      // the (normalised) target block, so target.* scoped facts work at the damage checkpoints
      psyRating = 0,
      // Force weapons (p.145): +psy rating damage/pen in a psyker's hands
      characteristics = {}
      // so ws_bonus/bs_bonus work at the damage checkpoints (Mighty Shot, Crushing Blow)
    } = opts;
    const parsed = parseDamageFormula(formula);
    if (!parsed) return { error: `Cannot parse damage formula "${formula}"` };
    const ctx = new RollContext({
      parsed,
      formula,
      qualities: canonList(qualities),
      sbTimes,
      strengthBonus,
      dos,
      action,
      location,
      damageType,
      rangeBand,
      rng,
      talents: canonList(talents),
      traits: canonList(traits),
      statuses,
      firingModes,
      configs,
      isMelee,
      aimValue,
      craftsmanship,
      targetArmour,
      target,
      psyRating,
      characteristics,
      // accumulators the effects mutate:
      extraDice: 0,
      keepHighest: null,
      tearing: false,
      rfThreshold: 10,
      dieTransforms: [],
      proven: null,
      primitive: null,
      modifiers: {}
    });
    runCheckpoint(registry, CHECKPOINTS.DAMAGE_POOL, ctx);
    const rolled = [];
    const diceToRoll = parsed.count + ctx.extraDice;
    for (let i = 0; i < diceToRoll; i++) rolled.push(d(parsed.sides, rng, `damage die ${i + 1}`));
    let kept = [...rolled];
    let discarded = [];
    if (ctx.keepHighest != null) {
      kept = [...rolled].sort((a, b) => b - a).slice(0, ctx.keepHighest);
      const pool = [...rolled];
      kept.forEach((k) => pool.splice(pool.indexOf(k), 1));
      discarded = pool;
    }
    ctx.kept = kept;
    ctx.discarded = discarded;
    runCheckpoint(registry, CHECKPOINTS.DIE_ADJUST, ctx);
    const righteousFury = [];
    const adjusted = kept.map((die) => {
      if (die >= ctx.rfThreshold) {
        const rfRoll = d(5, rng, "Righteous Fury crit");
        righteousFury.push({
          naturalRoll: die,
          rfRoll,
          effect: getCriticalDamage(damageType, location, rfRoll) ?? ""
        });
      }
      let v = die;
      for (const transform of ctx.dieTransforms) v = transform(v);
      return v;
    });
    if (parsed.flat) ctx.modifiers["weapon"] = parsed.flat;
    if (sbTimes > 0) ctx.modifiers["strength bonus"] = strengthBonus * sbTimes;
    runCheckpoint(registry, CHECKPOINTS.DAMAGE_MODS, ctx);
    const diceTotal = adjusted.reduce((a, b) => a + b, 0);
    const total = diceTotal + Object.values(ctx.modifiers).reduce((a, b) => a + b, 0);
    const result = {
      formula,
      tearing: ctx.tearing,
      dice: { rolled, kept, adjusted, discarded },
      modifiers: ctx.modifiers,
      righteousFury,
      proven: ctx.proven,
      primitive: ctx.primitive,
      // the (possibly overridden) damage type — a DAMAGE_POOL rule may change it
      // (Sanctified → "Holy"); defaults to the weapon's type.
      damageType: ctx.damageType ?? damageType,
      total
    };
    if (hasQuality(ctx.qualities, "Spray") && rolled.includes(9)) result.sprayJam = true;
    return result;
  }
  function applySoak({ damage, penetration = 0, armour = 0, toughnessBonus = 0, unnaturalToughness = 0, felling = 0 }) {
    const usableArmour = Math.max(0, armour - penetration);
    const effUnnatural = Math.max(0, unnaturalToughness - felling);
    const reduction = usableArmour + toughnessBonus + effUnnatural;
    return {
      armour,
      penetration,
      usableArmour,
      toughnessBonus,
      unnaturalToughness,
      felling,
      effectiveUnnatural: effUnnatural,
      reduction,
      woundsInflicted: Math.max(0, damage - reduction)
    };
  }
  function strengthBonusMultiple(weapon = {}, isMelee = false) {
    return isMelee || weapon.thrown === true ? weapon.sbMultiplier || 1 : 0;
  }
  function characteristicBonus(value, unnatural = 0) {
    return Math.floor((Number(value) || 0) / 10) + (Number(unnatural) || 0);
  }
  function runToHit(input, rng, registry) {
    const { characteristics = {}, weapon = {}, target } = input;
    const action = canonicalAction(input.action) ?? input.action ?? "Standard Attack";
    const actionInfo = COMBAT_ACTIONS[action] ?? COMBAT_ACTIONS["Standard Attack"];
    const isMelee = !!weapon.isMelee;
    const qualities = canonList(weapon.qualities);
    const baseTarget = isMelee ? characteristics.ws ?? 0 : characteristics.bs ?? 0;
    const rangeBand = isMelee ? "Melee" : input.rangeBand ?? "Normal Range";
    const aimValue = AIM_MODES[input.aim ?? "None"] ?? 0;
    const unnatural = input.unnatural ?? {};
    const unnaturalToHit = isMelee ? Number(unnatural.ws) || 0 : Number(unnatural.bs) || 0;
    const unnaturalStrength = Number(unnatural.s) || 0;
    const ctx = new RollContext({
      input,
      characteristics,
      weapon,
      target,
      action,
      actionInfo,
      isMelee,
      qualities,
      rangeBand,
      aimValue,
      rng,
      talents: canonList(input.talents),
      traits: canonList(input.traits),
      statuses: input.conditions ?? input.statuses ?? [],
      circumstances: input.circumstances ?? [],
      firingModes: input.firingModes ?? [],
      configs: input.configs ?? input.firingModes ?? [],
      craftsmanship: weapon.craftsmanship ?? "Common",
      psyRating: Number(input.psyRating) || 0,
      // Force weapons (p.145)
      combat: {
        dualWielding: !!(input.combat?.dualWielding ?? input.dualWielding),
        firingOffhand: !!(input.combat?.firingOffhand ?? input.firingOffhand),
        firingBoth: !!(input.combat?.firingBoth ?? input.firingBoth)
      },
      modifiers: {},
      effects: []
      // effects exists from MODIFIERS on (emit is legal there)
    });
    runCheckpoint(registry, CHECKPOINTS.MODIFIERS, ctx);
    const isSpray = hasQuality(qualities, "Spray");
    let test;
    if (isSpray) {
      test = {
        roll: 0,
        target: baseTarget,
        modifiers: {},
        modifierTotal: 0,
        modifiedTarget: baseTarget,
        success: true,
        dos: 1,
        dof: 0,
        unnatural: 0,
        bonusDos: 0,
        autoFailure: false,
        autoSuccess: false,
        autoHit: true
      };
    } else {
      test = rollTest({ target: baseTarget, modifiers: ctx.modifiers, label: "to-hit", unnatural: unnaturalToHit, system: input.system }, rng);
    }
    test.characteristic = isMelee ? "WS" : "BS";
    ctx.test = test;
    ctx.success = test.success;
    if (isSpray) {
      ctx.effects.push({ name: "Spray", effect: "no attack roll \u2014 everyone in the 30\xB0 cone is struck unless they pass a Challenging (+0) Agility test; always hits the Body; cannot make Called Shots" });
    }
    runCheckpoint(registry, CHECKPOINTS.POST_ROLL, ctx);
    const ammoUsed = isMelee ? 0 : (actionInfo.rate === "semi" ? weapon.rof?.burst || 1 : actionInfo.rate === "full" ? weapon.rof?.full || 1 : 1) * (hasQuality(input.configs ?? input.firingModes, "Maximal") ? 3 : 1);
    const base = {
      weapon: weapon.name ?? "Unnamed weapon",
      action,
      rangeBand,
      ammoUsed,
      test: { ...test, success: ctx.success },
      effects: ctx.effects,
      log: ctx.log,
      preventsParry: !!ctx.preventParry
      // Flexible: the defender cannot Parry this attack
    };
    if (!ctx.success) {
      ctx.scatterModifiers = {};
      runCheckpoint(registry, CHECKPOINTS.ON_MISS, ctx);
      let scatter;
      if (ctx.scatter?.active) {
        const modTotal = Object.values(ctx.scatterModifiers).reduce((a, b) => a + b, 0);
        const declared = (ctx.tableRolls ?? [])[0];
        const dirTable = declared && registry.table(declared.table);
        let direction, directionText = null;
        if (dirTable) {
          const res = resolveTable(dirTable, rng, declared.modifier);
          direction = res.roll;
          directionText = res.text;
        } else direction = d(10, rng, "scatter direction");
        scatter = {
          direction,
          baseDistance: ctx.scatter.base,
          modifiers: ctx.scatterModifiers,
          distance: Math.max(0, ctx.scatter.base + modTotal)
        };
        if (directionText) scatter.directionText = directionText;
        if (ctx.detonate) {
          const sb2 = characteristicBonus(characteristics.s, unnaturalStrength);
          const sbTimes2 = strengthBonusMultiple(weapon, isMelee);
          ctx.pen = Number(weapon.pen) || 0;
          ctx.penModifiers = {};
          ctx.firstLocation = "Body";
          runCheckpoint(registry, CHECKPOINTS.PENETRATION, ctx);
          const totalPen2 = ctx.pen + Object.values(ctx.penModifiers).reduce((a, b) => a + b, 0);
          const damage = rollHitDamage(weapon, action, { sb: sb2, sbTimes: sbTimes2 }, "Body", test.dos ?? 0, input, rng, registry);
          scatter.hit = {
            location: "Body",
            damageType: damage.damageType ?? weapon.damageType ?? "Impact",
            damage,
            penetration: ctx.pen,
            penetrationModifiers: ctx.penModifiers,
            totalPenetration: totalPen2
          };
        }
        if (ctx.smokeScreens?.length) scatter.smoke = ctx.smokeScreens;
      }
      return { ctx, base, success: false, scatter, hitMeta: null };
    }
    const accrual = actionInfo.hitAccrual ?? actionInfo.rate;
    const fireRate = actionInfo.cap === "wsb" ? Math.max(1, characteristicBonus(characteristics.ws, unnatural.ws)) : actionInfo.rate === "semi" ? Math.max(1, weapon.rof?.burst ?? 1) : actionInfo.rate === "full" ? Math.max(1, weapon.rof?.full ?? 1) : 1;
    if (accrual === "semi") ctx.additionalHits = Math.floor((test.dos - 1) / 2);
    else if (accrual === "full") ctx.additionalHits = test.dos - 1;
    else ctx.additionalHits = 0;
    ctx.fireRate = fireRate;
    runCheckpoint(registry, CHECKPOINTS.HIT_COUNT_MULT, ctx);
    if (actionInfo.rate !== "single" && ctx.additionalHits > fireRate - 1) ctx.additionalHits = fireRate - 1;
    if (ctx.additionalHits < 0) ctx.additionalHits = 0;
    runCheckpoint(registry, CHECKPOINTS.HIT_COUNT_BONUS, ctx);
    const additionalHits = ctx.additionalHits;
    const sb = characteristicBonus(characteristics.s, unnaturalStrength);
    const sbTimes = strengthBonusMultiple(weapon, isMelee);
    const firstLocation = isSpray ? "Body" : action === "Called Shot" && input.calledShotLocation ? input.calledShotLocation : getHitLocationForRoll(test.roll);
    const pen = Number(weapon.pen) || 0;
    ctx.pen = pen;
    ctx.penModifiers = {};
    ctx.firstLocation = firstLocation;
    runCheckpoint(registry, CHECKPOINTS.PENETRATION, ctx);
    const penModifiers = ctx.penModifiers;
    const totalPen = pen + Object.values(penModifiers).reduce((a, b) => a + b, 0);
    const locations = [];
    for (let i = 0; i <= additionalHits; i++) {
      locations.push(!isSpray && action === "Called Shot" && input.calledShotLocation ? input.calledShotLocation : ADDITIONAL_HIT_LOCATIONS[firstLocation][Math.min(i, 5)]);
    }
    const fellingReduction = ctx.unnaturalToughnessReduction || 0;
    return { ctx, base, success: true, scatter: void 0, hitMeta: { locations, sb, sbTimes, pen, penModifiers, totalPen, fellingReduction } };
  }
  function rollHitDamage(weapon, action, hitMeta, location, dos, src, rng, registry, targetArmour = 0) {
    return rollDamage({
      formula: weapon.damage,
      qualities: weapon.qualities ?? [],
      sbTimes: hitMeta.sbTimes,
      strengthBonus: hitMeta.sb,
      dos,
      action,
      location,
      damageType: weapon.damageType ?? "Impact",
      talents: src.talents ?? [],
      traits: src.traits ?? [],
      statuses: src.conditions ?? src.statuses ?? [],
      circumstances: src.circumstances ?? [],
      firingModes: src.firingModes ?? [],
      configs: src.configs ?? src.firingModes ?? [],
      isMelee: !!weapon.isMelee,
      aimValue: AIM_MODES[src.aim ?? "None"] ?? 0,
      rangeBand: weapon.isMelee ? "Melee" : src.rangeBand ?? "Normal Range",
      craftsmanship: weapon.craftsmanship ?? "Common",
      targetArmour,
      target: src.target ?? null,
      // target.* scoped facts at the damage checkpoints
      psyRating: Number(src.psyRating) || 0,
      // Force (p.145)
      characteristics: src.characteristics ?? {}
      // ws_bonus/bs_bonus (Mighty Shot, Crushing Blow)
    }, rng, registry);
  }
  function applyOnHit(hit, attacker, target, dmg, registry, rng, autoRoll, reduced = /* @__PURE__ */ new Map(), effArmour = null, system = "dh2") {
    const ctx = new RollContext({
      qualities: canonList(attacker.weapon?.qualities),
      target,
      location: hit.location,
      rng,
      targetArmour: effArmour ?? (Number(target?.armour) || 0),
      characteristics: attacker.characteristics ?? {},
      // bs_bonus etc. for ON_HIT expressions (Indirect's 1d10 − bs_bonus)
      isMelee: !!attacker.weapon?.isMelee,
      action: attacker.action ?? "Standard Attack",
      talents: canonList(attacker.talents),
      traits: canonList(attacker.traits),
      statuses: attacker.conditions ?? attacker.statuses ?? [],
      circumstances: attacker.circumstances ?? [],
      damageDealt: dmg.error ? 0 : dmg.total,
      woundsInflicted: hit.soak?.woundsInflicted ?? null,
      targetEffects: { tests: [], statuses: [], armour: [] }
    });
    runCheckpoint(registry, CHECKPOINTS.ON_HIT, ctx);
    const te = ctx.targetEffects;
    if (te.armour.length && target) resolveCorrosion(te.armour, hit, target, reduced);
    const tableRolls = [];
    for (const tr of ctx.tableRolls ?? []) {
      const tbl = registry.table(tr.table);
      if (!tbl) {
        tableRolls.push({ table: tr.table, error: "unknown roll_table", source: tr.source });
        continue;
      }
      const res = resolveTable(tbl, rng, tr.modifier, { row: tr.row });
      res.source = tr.source;
      if (tr.area != null) res.area = tr.area;
      tableRolls.push(res);
      for (const st of res.statuses) te.statuses.push({ source: res.table, status: st, value: null, reason: res.fixed ? `"${res.text}" on ${res.table}` : `rolled ${res.roll} on ${res.table}` });
    }
    if (target) resolveTargetTests(te.tests, target, rng, autoRoll, registry, system);
    for (const t of te.tests) {
      for (const st of t.resolved?.tableRoll?.statuses ?? [])
        te.statuses.push({ source: t.resolved.tableRoll.table, status: st, value: null, reason: `failed ${t.characteristic} test \u2192 rolled ${t.resolved.tableRoll.roll}` });
      if (t.resolved?.appliedCondition) {
        const ac = t.resolved.appliedCondition;
        te.statuses.push({ source: t.source, status: ac.name, value: ac.value ?? null, duration: ac.duration ?? null, location: ac.location ?? null, reason: `failed ${t.characteristic} test` });
      }
    }
    if (te.tests.some((t) => t.avoidsHit && t.resolved?.success)) {
      hit.avoided = true;
      hit.avoidedBy = te.tests.find((t) => t.avoidsHit && t.resolved?.success)?.characteristic;
    }
    if (ctx.smokeScreens?.length) hit.smoke = ctx.smokeScreens;
    if (ctx.hitScatterDistance != null) {
      const dirTable = registry.table("Scatter Diagram");
      const dir = dirTable ? resolveTable(dirTable, rng) : { roll: d(10, rng, "scatter direction") };
      hit.scatter = { direction: dir.roll, distance: ctx.hitScatterDistance };
      if (dir.text) hit.scatter.directionText = dir.text;
    }
    if (te.tests.length || te.statuses.length || te.armour.length || tableRolls.length) {
      if (tableRolls.length) te.tableRolls = tableRolls;
      hit.targetEffects = te;
    }
  }
  function resolveCorrosion(declarations, hit, target, reduced) {
    const baseArmour = Number(target.armour) || 0;
    for (const dec of declarations) {
      const already = reduced.get(hit.location) || 0;
      const apBefore = Math.max(0, baseArmour - already);
      dec.rolled = dec.amount;
      dec.apBefore = apBefore;
      dec.apAfter = Math.max(0, apBefore - dec.amount);
      dec.excessToWounds = Math.max(0, dec.amount - apBefore);
      reduced.set(hit.location, already + dec.amount);
      hit.corrosiveWounds = (hit.corrosiveWounds || 0) + dec.excessToWounds;
    }
  }
  function resolveAttack(input, rng = Math.random, registry = defaultRegistry) {
    const { weapon = {}, target, characteristics = {} } = input;
    const autoResolveTests = !!input.autoResolveTests;
    const action = canonicalAction(input.action) ?? input.action ?? "Standard Attack";
    const { ctx, base, success, scatter, hitMeta } = runToHit(input, rng, registry);
    const result = { ...base, hits: [] };
    if (!success) {
      if (scatter) result.scatter = scatter;
      return result;
    }
    const reduced = /* @__PURE__ */ new Map();
    for (let i = 0; i < hitMeta.locations.length; i++) {
      const location = hitMeta.locations[i];
      const dmg = rollHitDamage(weapon, action, hitMeta, location, ctx.test.dos, input, rng, registry, Number(target?.armour) || 0);
      const hit = {
        hitNumber: i + 1,
        location,
        damageType: dmg.damageType ?? weapon.damageType ?? "Impact",
        damage: dmg,
        penetration: hitMeta.pen,
        penetrationModifiers: hitMeta.penModifiers,
        totalPenetration: hitMeta.totalPen
      };
      const effArmour = Math.max(0, (Number(target?.armour) || 0) - (reduced.get(location) || 0));
      if (target && !dmg.error) {
        hit.soak = applySoak({
          damage: dmg.total,
          penetration: hitMeta.totalPen,
          armour: effArmour,
          toughnessBonus: target.toughnessBonus ?? characteristicBonus(characteristics.t),
          unnaturalToughness: Number(target.unnaturalToughness) || 0,
          felling: hitMeta.fellingReduction || 0
        });
      }
      applyOnHit(hit, input, target, dmg, registry, rng, autoResolveTests, reduced, effArmour, input.system);
      if (dmg.sprayJam && !result.effects.some((e) => e.name === "Jam")) {
        result.effects.push({ name: "Jam", effect: "Spray: a natural 9 was rolled on a damage die \u2014 the weapon jams after this attack (p.149)" });
      }
      result.hits.push(hit);
    }
    result.totalWounds = target ? result.hits.reduce((a, h) => a + (h.avoided ? 0 : (h.soak?.woundsInflicted ?? 0) + (h.corrosiveWounds ?? 0)), 0) : void 0;
    return result;
  }
  var CHARACTERISTIC_KEY = { toughness: "toughness", agility: "agility", strength: "strength", willpower: "willpower" };
  function resolveTargetTests(tests, target, rng, autoRoll = true, registry = null, system = "dh2") {
    for (const t of tests) {
      const key = CHARACTERISTIC_KEY[String(t.characteristic).toLowerCase()];
      const charVal = key ? target?.[key] : void 0;
      if (charVal == null) {
        t.note = `no defender ${t.characteristic} supplied`;
        continue;
      }
      t.characteristicValue = charVal;
      t.threshold = charVal + t.modifier;
      if (autoRoll) {
        const tt = rollTest({ target: charVal, modifiers: { test: t.modifier }, label: `${t.characteristic} test`, system }, rng);
        t.resolved = {
          roll: tt.roll,
          modifiedTarget: tt.modifiedTarget,
          success: tt.success,
          dos: tt.dos,
          dof: tt.dof,
          outcome: tt.success ? "resisted" : t.onFail
        };
        if (!tt.success && t.onFailRollTable) {
          const tbl = registry?.table(t.onFailRollTable);
          t.resolved.tableRoll = tbl ? resolveTable(tbl, rng) : { table: t.onFailRollTable, error: "unknown roll_table" };
        }
        if (!tt.success && t.onFailApply) t.resolved.appliedCondition = t.onFailApply;
        if (!tt.success && typeof t.onFailDamage === "function") t.resolved.damage = t.onFailDamage();
      } else if (t.onFailApply) {
        t.appliedConditionOnFail = t.onFailApply;
      }
      if (typeof t.onFailDamage === "function") t.onFailDamage = "rolled on failure";
    }
  }
  function resolveParry(input, rng = Math.random, registry = defaultRegistry) {
    const { characteristics = {}, weapon = {} } = input;
    const qualities = canonList(weapon.qualities);
    const opposing = input.against ?? null;
    const ctx = new RollContext({
      input,
      characteristics,
      weapon,
      qualities,
      opposingProvided: !!opposing,
      opposingQualities: canonList(opposing?.qualities),
      action: "Parry",
      isMelee: true,
      rangeBand: "Melee",
      aimValue: 0,
      rng,
      craftsmanship: weapon.craftsmanship ?? "Common",
      talents: canonList(input.talents),
      traits: canonList(input.traits),
      statuses: input.conditions ?? input.statuses ?? [],
      circumstances: input.circumstances ?? [],
      combat: { dualWielding: false, firingOffhand: false, firingBoth: false },
      effects: [],
      modifiers: {}
    });
    if (input.customModifier) ctx.modifiers.modifier = Number(input.customModifier) || 0;
    runCheckpoint(registry, CHECKPOINTS.PARRY, ctx);
    if (ctx.cannotParry) {
      return {
        weapon: weapon.name ?? "Unnamed weapon",
        action: "Parry",
        prevented: true,
        note: "Parry impossible \u2014 the weapon is Unwieldy (cannot be used to Parry)",
        test: { success: false, characteristic: "WS", cannotParry: true },
        effects: ctx.effects,
        log: ctx.log
      };
    }
    const test = rollTest({ target: characteristics.ws ?? 0, modifiers: ctx.modifiers, label: "parry (WS)", unnatural: Number(input.unnatural?.ws) || 0, system: input.system }, rng);
    test.characteristic = "WS";
    ctx.test = test;
    ctx.success = test.success;
    ctx.tableRolls = [];
    runCheckpoint(registry, CHECKPOINTS.POST_PARRY, ctx);
    const tableRolls = [];
    for (const tr of ctx.tableRolls) {
      const tbl = registry.table(tr.table);
      if (!tbl) {
        tableRolls.push({ table: tr.table, error: "unknown roll_table", source: tr.source });
        continue;
      }
      const res = resolveTable(tbl, rng, tr.modifier, { row: tr.row });
      res.source = tr.source;
      tableRolls.push(res);
    }
    const out = {
      weapon: weapon.name ?? "Unnamed weapon",
      action: "Parry",
      test,
      effects: ctx.effects,
      log: ctx.log
    };
    if (tableRolls.length) out.tableRolls = tableRolls;
    return out;
  }
  function resolveDodge(defender, rng, registry) {
    const c = defender.characteristics ?? {};
    const ctx = new RollContext({
      input: defender,
      characteristics: c,
      weapon: {},
      qualities: [],
      action: "Dodge",
      isMelee: false,
      rangeBand: "Melee",
      aimValue: 0,
      rng,
      craftsmanship: "Common",
      talents: canonList(defender.talents),
      traits: canonList(defender.traits),
      statuses: defender.conditions ?? defender.statuses ?? [],
      circumstances: defender.circumstances ?? [],
      combat: { dualWielding: false, firingOffhand: false, firingBoth: false },
      modifiers: {}
    });
    if (defender.evasion?.modifier) ctx.modifiers.modifier = Number(defender.evasion.modifier) || 0;
    runCheckpoint(registry, CHECKPOINTS.EVASION, ctx);
    const test = rollTest({ target: c.agility ?? c.ag ?? 0, modifiers: ctx.modifiers, label: "dodge (Ag)", unnatural: Number(defender.unnatural?.ag) || 0, system: defender.system }, rng);
    test.characteristic = "Ag";
    return { mode: "dodge", test, log: ctx.log };
  }
  var defenderTarget = (d2) => ({
    armour: Number(d2.armour) || 0,
    toughnessBonus: d2.toughnessBonus ?? characteristicBonus(d2.characteristics?.t),
    unnaturalToughness: Number(d2.unnaturalToughness) || 0,
    toughness: d2.characteristics?.t ?? 0,
    strength: d2.characteristics?.s ?? 0,
    agility: d2.characteristics?.ag ?? d2.characteristics?.agility ?? 0,
    willpower: d2.characteristics?.wp ?? d2.characteristics?.willpower ?? 0,
    traits: canonList(d2.traits)
    // so target_has_trait() works (Sanctified vs Daemonic)
  });
  function engageAttackRoll(attacker, registry = defaultRegistry, rng = Math.random, defender = null) {
    const input = defender ? { ...attacker, target: defenderTarget(defender) } : attacker;
    const { base, success, scatter, hitMeta } = runToHit(input, rng, registry);
    const out = { ...base, success, hits: [] };
    if (scatter) out.scatter = scatter;
    if (success) {
      out.hits = hitMeta.locations.map((location, i) => ({ hitNumber: i + 1, location }));
      out.meta = { dos: out.test.dos, sb: hitMeta.sb, sbTimes: hitMeta.sbTimes, pen: hitMeta.pen, penModifiers: hitMeta.penModifiers, totalPen: hitMeta.totalPen, fellingReduction: hitMeta.fellingReduction };
    }
    return out;
  }
  function engageDamage(attacker, attackState, registry = defaultRegistry, rng = Math.random, defender = null) {
    const weapon = attacker.weapon ?? {};
    const action = attacker.action ?? "Standard Attack";
    const meta = attackState.meta ?? {};
    const targetArmour = Number(defender?.armour) || 0;
    const src = defender ? { ...attacker, target: defenderTarget(defender) } : attacker;
    const hits = (attackState.hits ?? []).map((h) => {
      const dmg = rollHitDamage(weapon, action, meta, h.location, meta.dos, src, rng, registry, targetArmour);
      return { hitNumber: h.hitNumber, location: h.location, damageType: dmg.damageType ?? weapon.damageType ?? "Impact", damage: dmg, penetration: meta.pen, penetrationModifiers: meta.penModifiers, totalPenetration: meta.totalPen, fellingReduction: meta.fellingReduction || 0 };
    });
    return { hits };
  }
  function engageEvasion(defender, attackDos, registry = defaultRegistry, rng = Math.random, attackPreventsParry = false, attackerWeapon = null) {
    const mode = defender.evasion?.mode;
    if (mode !== "dodge" && mode !== "parry") return { reaction: null, evaded: 0 };
    if (mode === "parry" && attackPreventsParry) {
      return { reaction: { mode: "parry", prevented: true, note: "Parry prevented \u2014 the attacking weapon is Flexible (cannot be Parried)" }, evaded: 0 };
    }
    const reaction = mode === "parry" ? { mode: "parry", ...resolveParry({ characteristics: { ws: defender.characteristics?.ws ?? 0 }, weapon: defender.weapon ?? {}, against: attackerWeapon, customModifier: defender.evasion?.modifier, unnatural: defender.unnatural, talents: defender.talents, traits: defender.traits, statuses: defender.conditions ?? defender.statuses, circumstances: defender.circumstances, system: defender.system }, rng, registry) } : resolveDodge(defender, rng, registry);
    if (reaction.prevented) return { reaction, evaded: 0 };
    const evaded = reaction.test.success ? mode === "parry" ? 1 : 1 + Math.floor(reaction.test.dos / 2) : 0;
    return { reaction, evaded };
  }
  function engageOnHit(attacker, defender, damageHits, evaded, options = {}, registry = defaultRegistry, rng = Math.random) {
    const target = defenderTarget(defender);
    const field = defender.field;
    let fieldDown = false;
    const reduced = /* @__PURE__ */ new Map();
    for (const [loc, n] of Object.entries(options.armourDamage ?? {})) reduced.set(loc, Number(n) || 0);
    const hits = damageHits.map((h, i) => {
      const hit = { ...h };
      if (i < evaded) {
        hit.evaded = true;
        return hit;
      }
      if (field && field.rating > 0 && !fieldDown) {
        const roll = d(100, rng, `force field (hit ${i + 1})`);
        const absorbed = roll <= field.rating;
        const overloaded = field.overloadMax > 0 && roll <= field.overloadMax;
        hit.field = { roll, rating: field.rating, absorbed, overloaded };
        if (overloaded) fieldDown = true;
        if (absorbed) {
          hit.fieldAbsorbed = true;
          return hit;
        }
      }
      const effArmour = Math.max(0, (Number(target.armour) || 0) - (reduced.get(hit.location) || 0));
      if (!hit.damage.error) {
        hit.soak = applySoak({ damage: hit.damage.total, penetration: hit.totalPenetration, armour: effArmour, toughnessBonus: target.toughnessBonus, unnaturalToughness: target.unnaturalToughness, felling: hit.fellingReduction || 0 });
      }
      applyOnHit(hit, attacker, target, hit.damage, registry, rng, options.autoResolveTests, reduced, effArmour, options.system);
      return hit;
    });
    const totalWounds = hits.reduce((a, h) => a + (h.evaded || h.fieldAbsorbed || h.avoided ? 0 : (h.soak?.woundsInflicted ?? 0) + (h.corrosiveWounds ?? 0)), 0);
    return { hits, totalWounds, fieldDown };
  }
  function withEngagementSystem({ attacker = {}, defender = {}, options = {}, system: top }) {
    const system = top ?? options?.system ?? attacker?.system ?? defender?.system ?? "dh2";
    return {
      attacker: { ...attacker, system: attacker?.system ?? system },
      defender: { ...defender, system: defender?.system ?? system },
      options: { ...options, system }
    };
  }
  function resolveEngagement(input, rng = Math.random, registry = defaultRegistry) {
    const { attacker, defender, options } = withEngagementSystem(input);
    const attack = engageAttackRoll(attacker, registry, rng, defender);
    const result = { attack, reaction: null, defender: { evaded: 0, fieldDown: false } };
    if (!attack.success || !attack.hits.length) return result;
    attack.hits = engageDamage(attacker, attack, registry, rng, defender).hits;
    const ev = engageEvasion(defender, attack.test.dos, registry, rng, attack.preventsParry, attacker.weapon ?? null);
    result.reaction = ev.reaction;
    const evaded = Math.min(ev.evaded, attack.hits.length);
    result.defender.evaded = evaded;
    const onhit = engageOnHit(attacker, defender, attack.hits, evaded, options, registry, rng);
    attack.hits = onhit.hits;
    attack.totalWounds = onhit.totalWounds;
    result.defender.fieldDown = onhit.fieldDown;
    return result;
  }

  // api/lib/rules/dependencies.mjs
  var DEPENDENCIES = {
    talents: {
      // --- in the DSL today -------------------------------------------------
      "Ambidextrous": { requires: [{ characteristic: "ag", min: 30 }] },
      "Swift Attack": { page: 131, requires: [{ characteristic: "ws", min: 30 }] },
      "Lightning Attack": { page: 129, requires: ["Swift Attack"] },
      "Two-Weapon Master": { page: 132, requires: ["Ambidextrous", "Two-Weapon Wielder", { characteristic: "ag", min: 45 }, { anyOf: [{ characteristic: "bs", min: 40 }, { characteristic: "ws", min: 40 }] }] },
      "Crushing Blow": { page: 125, requires: [{ characteristic: "ws", min: 40 }] },
      "Mighty Shot": { page: 130, requires: [{ characteristic: "bs", min: 40 }] },
      "Marksman": { page: 130, requires: [{ characteristic: "bs", min: 35 }] },
      "Precision Killer": { page: 130, requires: [{ anyOf: [{ characteristic: "bs", min: 40 }, { characteristic: "ws", min: 40 }] }] },
      "Die Hard": { page: 125, requires: [{ characteristic: "wp", min: 40 }] },
      "Iron Jaw": { page: 128, requires: [{ characteristic: "t", min: 40 }] },
      // Hatred, Two-Weapon Wielder: Prerequisite "—" (none).
      // --- enumerated in advance of the DSL ----------------------------------
      "Hammer Blow": { requires: ["Crushing Blow"] },
      "Double Tap": { page: 125, requires: ["Two-Weapon Wielder"] },
      "Hip Shooting": { page: 128, requires: [{ characteristic: "bs", min: 40 }, { characteristic: "ag", min: 40 }] },
      "Deathdealer": { page: 125, requires: [{ anyOf: [{ characteristic: "bs", min: 45 }, { characteristic: "ws", min: 45 }] }] }
    },
    // DH2 traits are innate — none of the authored ones carry prerequisites.
    // The structure is here so trait dependencies can be enumerated the same way.
    traits: {}
  };
  var hasActive = (list, name) => (list ?? []).some((x) => normName(entryName(x)).startsWith(normName(name)));
  function checkDependencies(config = {}, known = {}) {
    const knownNames = new Set([...known.talents ?? [], ...known.traits ?? []].map(normName));
    const chars = config.characteristics ?? {};
    const activeAll = [...config.talents ?? [], ...config.traits ?? []];
    const evalReq = (req) => {
      if (typeof req === "string") {
        if (!knownNames.has(normName(req))) return { checkable: false };
        return { checkable: true, ok: hasActive(activeAll, req), text: `the ${req} talent` };
      }
      if (req.anyOf) {
        const subs = req.anyOf.map(evalReq).filter((s) => s.checkable);
        if (!subs.length) return { checkable: false };
        return { checkable: true, ok: subs.some((s) => s.ok), text: subs.map((s) => s.text).join(" or ") };
      }
      if (req.characteristic) {
        const v = chars[req.characteristic];
        if (v == null || v === "") return { checkable: false };
        return { checkable: true, ok: Number(v) >= req.min, text: `${req.characteristic.toUpperCase()} ${req.min}` };
      }
      return { checkable: false };
    };
    const warnings = [];
    for (const [kind, table, list] of [
      ["talent", DEPENDENCIES.talents, config.talents],
      ["trait", DEPENDENCIES.traits, config.traits]
    ]) {
      for (const [subject, entry] of Object.entries(table)) {
        if (!hasActive(list, subject)) continue;
        for (const req of entry.requires ?? []) {
          const r = evalReq(req);
          if (r.checkable && !r.ok) {
            warnings.push({
              subject,
              kind,
              requirement: r.text,
              page: entry.page ?? null,
              message: `${subject} requires ${r.text}${entry.page ? ` (p.${entry.page})` : ""} \u2014 missing from the active configuration`
            });
          }
        }
      }
    }
    return warnings;
  }

  // api/data/characters/roster.mjs
  var CHARACTER_ROSTER = [
    {
      "id": "jack-balvdin-first-officer",
      "name": '"Jack" "Balvdin?" (First Officer)',
      "doc": {
        "schemaVersion": 3,
        "kind": "dh2.character",
        "system": "dh2",
        "name": '"Jack" "Balvdin?" (First Officer)',
        "characteristics": {
          "ws": {
            "base": 36,
            "advances": 0,
            "modifiers": []
          },
          "bs": {
            "base": 39,
            "advances": 5,
            "modifiers": []
          },
          "s": {
            "base": 23,
            "advances": 2,
            "modifiers": []
          },
          "t": {
            "base": 26,
            "advances": 3,
            "modifiers": []
          },
          "ag": {
            "base": 56,
            "advances": 1,
            "modifiers": []
          },
          "int": {
            "base": 34,
            "advances": 0,
            "modifiers": []
          },
          "per": {
            "base": 41,
            "advances": 0,
            "modifiers": []
          },
          "wp": {
            "base": 40,
            "advances": 0,
            "modifiers": []
          },
          "fel": {
            "base": 46,
            "advances": 1,
            "modifiers": []
          }
        },
        "unnatural": {},
        "armour": {
          "head": 0,
          "body": 0,
          "leftArm": 0,
          "rightArm": 0,
          "leftLeg": 0,
          "rightLeg": 0
        },
        "wounds": {
          "critical": 0,
          "current": 1,
          "max": 13
        },
        "fate": {
          "current": 1,
          "max": 2
        },
        "fatigue": {
          "current": 0
        },
        "skills": {
          "Acrobatics": {
            "advances": 1
          },
          "Athletics": {
            "advances": 1
          },
          "Awareness": {
            "advances": 1
          },
          "Charm": {
            "advances": 1
          },
          "Command": {
            "advances": 1
          },
          "Commerce": {
            "advances": 0
          },
          "Common Lore": {
            "specialities": {
              "Underworld": {
                "advances": 1
              }
            }
          },
          "Deceive": {
            "advances": 1
          },
          "Dodge": {
            "advances": 4
          },
          "Forbidden Lore": {
            "specialities": {}
          },
          "Inquiry": {
            "advances": 1
          },
          "Interrogation": {
            "advances": 0
          },
          "Intimidate": {
            "advances": 0
          },
          "Linguistics": {
            "specialities": {}
          },
          "Logic": {
            "advances": 0
          },
          "Medicae": {
            "advances": 0
          },
          "Navigate": {
            "specialities": {
              "Surface": {
                "advances": 1
              }
            }
          },
          "Operate": {
            "specialities": {
              "Aeronautica": {
                "advances": 1
              },
              "Surface": {
                "advances": 1
              },
              "Voidship": {
                "advances": 0
              }
            }
          },
          "Parry": {
            "advances": 0
          },
          "Psyniscience": {
            "advances": 0
          },
          "Scholastic Lore": {
            "specialities": {
              "All": {
                "advances": 0
              }
            }
          },
          "Scrutiny": {
            "advances": 1
          },
          "Security": {
            "advances": 0
          },
          "Sleight of Hand": {
            "advances": 0
          },
          "Stealth": {
            "advances": 1
          },
          "Survival": {
            "advances": 0
          },
          "Tech-Use": {
            "advances": 0
          },
          "Trade": {
            "specialities": {
              "NA": {
                "advances": 0
              }
            }
          }
        },
        "xp": {
          "total": 18500,
          "ledger": [
            {
              "name": "Agility Rank 1",
              "cost": 100,
              "source": "Creation"
            },
            {
              "name": "Step Aside",
              "cost": 400,
              "source": "Creation"
            },
            {
              "name": "Ambidextrous",
              "cost": 300,
              "source": "Creation"
            },
            {
              "name": "Rapid Reload",
              "cost": 300,
              "source": "Creation"
            },
            {
              "name": "Two-Weapon Wielder",
              "cost": 300,
              "source": "Creation"
            },
            {
              "name": "Ballistic Skill Rank 1",
              "cost": 100,
              "source": "Creation"
            },
            {
              "name": "Ballistic Skill Rank 2",
              "cost": 250,
              "source": "Creation"
            },
            {
              "name": "Ballistic Skill Rank 3",
              "cost": 500,
              "source": "Creation"
            },
            {
              "name": "Dodge Rank 2",
              "cost": 200,
              "source": "Creation"
            },
            {
              "name": "Charm Rank 1",
              "cost": 100,
              "source": "Creation"
            },
            {
              "name": "Agility Rank 2",
              "cost": 250,
              "source": "Creation"
            },
            {
              "name": "Jaded",
              "cost": 300,
              "source": "11/19/2017"
            },
            {
              "name": "Awareness 1",
              "cost": 200,
              "source": "11/19/2017"
            },
            {
              "name": "Two-Weapon Master",
              "cost": 600,
              "source": "11/19/2017"
            },
            {
              "name": "Scrutiny 1",
              "cost": 100,
              "source": "11/19/2017"
            },
            {
              "name": "Ballistics 4",
              "cost": 750,
              "source": "/2019"
            },
            {
              "name": "Fellowship 1",
              "cost": 100,
              "source": "/2019"
            },
            {
              "name": "Deceive Rank 1",
              "cost": 100,
              "source": "/2019"
            },
            {
              "name": "Acrobatics Rank 1",
              "cost": 100,
              "source": "/2019"
            },
            {
              "name": "Dodge Rank 3",
              "cost": 300,
              "source": "/2019"
            },
            {
              "name": "Dodge Rank 4",
              "cost": 400,
              "source": "/2019"
            },
            {
              "name": "Operate: Surface",
              "cost": 200,
              "source": "Skills we have 2"
            },
            {
              "name": "Fellowship 2",
              "cost": 250,
              "source": "Acro"
            },
            {
              "name": "Agility 3",
              "cost": 500,
              "source": "Charm"
            },
            {
              "name": "Double Tap",
              "cost": 450,
              "source": "Deceive"
            },
            {
              "name": "Hard Target",
              "cost": 300,
              "source": "Dodge"
            },
            {
              "name": "Operate Aeronautica 1",
              "cost": 200,
              "source": "Slight of Hand"
            },
            {
              "name": "Operate Aeronautica 2",
              "cost": 400,
              "source": "Slight of Hand"
            },
            {
              "name": "Operate Aeronautica 3",
              "cost": 600,
              "source": "Slight of Hand"
            },
            {
              "name": "Ballistics Skill 5",
              "cost": 1250,
              "source": "Slight of Hand"
            },
            {
              "name": "Inquiry 1",
              "cost": 100,
              "source": "4/5/2020"
            },
            {
              "name": "Weapon Training: Mass Driver",
              "cost": 200,
              "source": "4/5/2020"
            },
            {
              "name": "Toughness 1",
              "cost": 250,
              "source": "4/5/2020"
            },
            {
              "name": "Resistance: Fear",
              "cost": 300,
              "source": "8/2/2020"
            },
            {
              "name": "Agility 4",
              "cost": 750,
              "source": "8/2/2020"
            },
            {
              "name": "Mighty Shot",
              "cost": 600,
              "source": "8/2/2020"
            },
            {
              "name": "Athletics 1",
              "cost": 200,
              "source": "8/2/2020"
            },
            {
              "name": "Deceive 2",
              "cost": 200,
              "source": "5/2/2021"
            },
            {
              "name": "Command 1",
              "cost": 200,
              "source": "11/21/2021"
            },
            {
              "name": "Fellowship 3",
              "cost": 500,
              "source": "11/21/2021"
            },
            {
              "name": "Command 2",
              "cost": 400,
              "source": "11/21/2021"
            },
            {
              "name": "Charm 2",
              "cost": 200,
              "source": "11/21/2021"
            },
            {
              "name": "Inquiry 2",
              "cost": 200,
              "source": "11/21/2021"
            },
            {
              "name": "Weapon Training: Needle-Pistol",
              "cost": 200,
              "source": "11/21/2021"
            },
            {
              "name": "Sleight Of Hand 1",
              "cost": 200,
              "source": "11/21/2021"
            },
            {
              "name": "Target Selection",
              "cost": 400,
              "source": "11/21/2021"
            },
            {
              "name": "Marksman",
              "cost": 300,
              "source": "11/21/2021"
            },
            {
              "name": "Navigate Surface",
              "cost": 300,
              "source": "11/21/2021"
            },
            {
              "name": "Willpower 1",
              "cost": 500,
              "source": "11/21/2021"
            },
            {
              "name": "Willpower 2",
              "cost": 750,
              "source": "11/21/2021"
            },
            {
              "name": "Ballistics Skill 5",
              "cost": 1250,
              "source": "1/28/2023"
            },
            {
              "name": "Resistance: Psychic Powers",
              "cost": 300,
              "source": "10/15/2023"
            },
            {
              "name": "Exotic Weapon Training: Radium",
              "cost": 450,
              "source": "10/15/2023"
            },
            {
              "name": "Syndicate Scab Brawler",
              "cost": 300,
              "source": "12/15/2024"
            },
            {
              "name": "Inescapable Attack",
              "cost": 300,
              "source": "12/15/2024"
            },
            {
              "name": "Independent Targetting",
              "cost": 300,
              "source": "12/15/2024"
            },
            {
              "name": "Able Gunman",
              "cost": 300,
              "source": "12/15/2024"
            },
            {
              "name": "Exotic Weapon Training: Volkite Disruptor",
              "cost": 450,
              "source": "12/15/2024"
            },
            {
              "name": "Track The Target",
              "cost": 300,
              "source": "10/2/2025"
            },
            {
              "name": "Weapon Skill 1",
              "cost": 500,
              "source": "10/2/2025"
            },
            {
              "name": "Unarmed Specialist",
              "cost": 900,
              "source": "10/2/2025"
            },
            {
              "name": "This'll Do",
              "cost": 600,
              "source": "10/2/2025"
            }
          ],
          "spent": 18500
        },
        "aptitudes": [
          {
            "name": "Perception",
            "source": "Homeworld"
          },
          {
            "name": "Social",
            "source": "Background"
          },
          {
            "name": "Fellowship",
            "source": "Role"
          },
          {
            "name": "Agility",
            "source": "Role"
          },
          {
            "name": "Ballistic Skill",
            "source": "Role"
          },
          {
            "name": "Defense",
            "source": "Role"
          },
          {
            "name": "Finesse",
            "source": "Role"
          }
        ],
        "tarot": {},
        "psy": {
          "rating": 0,
          "class": "none",
          "sustained": 0
        },
        "psychicPowers": [],
        "insanity": {
          "points": 3,
          "disorders": []
        },
        "corruption": {
          "points": 1,
          "malignancies": [],
          "mutations": []
        },
        "criticalInjuries": [],
        "amputations": [],
        "talents": [
          "Step Aside",
          "Quick Draw",
          "Ambidextrous",
          "Rapid Reload",
          "Two-Weapon Wielder",
          "Double-Tap",
          "Jaded",
          "Two-Weapon Master",
          "Hard Target",
          "Resistance: Fear",
          "Mighty Shot",
          "Marksman",
          "Target Selection",
          "Hatred: Genestealers",
          "Resistance: Psychic Powers",
          "Able Gunman",
          "Track The Target",
          "Unarmed Specialist",
          "This'll Do"
        ],
        "traits": [],
        "conditions": [],
        "circumstances": [],
        "weapons": [
          {
            "name": "Pummeller x 2",
            "class": "basic",
            "damage": "1d10+3",
            "pen": 0,
            "damageType": "Impact",
            "qualities": [
              "Accurate",
              "Felling(2)",
              "Silencer",
              "Custom Grip"
            ],
            "craftsmanship": "Common",
            "rof": {
              "single": true,
              "burst": 2,
              "full": 0
            },
            "clip": {
              "max": 8,
              "value": 8
            }
          },
          {
            "name": "Volkite Disruptor",
            "class": "basic",
            "damage": "1d10+8",
            "pen": 0,
            "damageType": "Energy",
            "qualities": [
              "Reliable (Good)"
            ],
            "craftsmanship": "Good",
            "rof": {
              "single": true,
              "burst": 3,
              "full": 0
            },
            "clip": {
              "max": 6,
              "value": 6
            }
          },
          {
            "name": "Needle Pistol",
            "class": "basic",
            "damage": "1d10+2",
            "pen": 0,
            "damageType": "Rending",
            "qualities": [
              "Accurate",
              "Felling(4)",
              "Toxic (5)",
              "Reliable(Good)"
            ],
            "craftsmanship": "Good",
            "rof": {
              "single": true,
              "burst": 0,
              "full": 0
            },
            "clip": {
              "max": 9,
              "value": 9
            }
          },
          {
            "name": "Radium Pistol",
            "class": "basic",
            "damage": "1d10+3",
            "pen": 0,
            "damageType": "Impact",
            "qualities": [
              "Felling (20)",
              "Rld 1 Full (w/ rapid). Cust Grip",
              "Exp Mag",
              "Mod Stock"
            ],
            "craftsmanship": "Good",
            "rof": {
              "single": true,
              "burst": 0,
              "full": 0
            },
            "clip": {
              "max": 6,
              "value": 6
            }
          }
        ],
        "armourItems": [],
        "gear": [
          {
            "name": "Stone Badge",
            "equipped": true
          },
          {
            "name": "Volkite Disruptor",
            "equipped": true,
            "weight": 5
          },
          {
            "name": "Needle Pistol",
            "equipped": true,
            "weight": 1.5
          },
          {
            "name": "Best Quality Imperial Guard Flak Armor",
            "equipped": true,
            "weight": 11
          },
          {
            "name": "Clip and Drop Harness",
            "equipped": true,
            "weight": 2
          },
          {
            "name": "stablight",
            "equipped": true,
            "weight": 0.5
          },
          {
            "name": "Microbead",
            "equipped": true
          },
          {
            "name": "Radium Pistol (Good)",
            "equipped": true,
            "weight": 2.5
          },
          {
            "name": "Voidsuit",
            "equipped": true
          },
          {
            "name": "Grappnel & Line",
            "equipped": true,
            "weight": 2
          },
          {
            "name": "Everstone",
            "equipped": true
          },
          {
            "name": "Good Respirator",
            "equipped": true,
            "weight": 1
          },
          {
            "name": "injector, 2 doses of obscura or slaught",
            "equipped": true
          },
          {
            "name": "Hoenn League Pin Case + Id",
            "equipped": true
          },
          {
            "name": "Backpack",
            "equipped": true,
            "weight": 2
          },
          {
            "name": "2x Smoke Grenade",
            "equipped": true,
            "weight": 1
          },
          {
            "name": "stake (vamp stabber)",
            "equipped": true
          },
          {
            "name": "Magnoculars",
            "equipped": true,
            "weight": 0.5
          },
          {
            "name": "Manacles",
            "equipped": true,
            "weight": 1
          },
          {
            "name": "Pict Recorder",
            "equipped": true,
            "weight": 1
          },
          {
            "name": "Super Potion",
            "equipped": true
          },
          {
            "name": "Recaf",
            "equipped": true
          },
          {
            "name": "Cameleoline Cloak",
            "equipped": true,
            "weight": 0.5
          },
          {
            "name": "Necron Ambassador Disc",
            "equipped": true
          },
          {
            "name": "Lairon, Mudkip Prisms",
            "equipped": true,
            "weight": 1
          },
          {
            "name": "1 Immolator Grenades",
            "equipped": true,
            "quantity": 1,
            "weight": 0.5
          },
          {
            "name": "chrono",
            "equipped": true,
            "weight": 0
          }
        ],
        "field": {
          "rating": 0,
          "overloadMax": 0
        },
        "source": {
          "adapter": "xlsx-campaign-v3",
          "file": "_Jack_.xlsx",
          "importedAt": "2026-07-12T00:48:02.367Z",
          "unmapped": [
            "armour worn as items (the STATS AP scalar is the flat armour block)",
            "house content (Dramatic Moments, custom traits)",
            "weapon trainings"
          ]
        }
      }
    },
    {
      "id": "augustine-haake",
      "name": "Augustine Haake",
      "doc": {
        "schemaVersion": 3,
        "kind": "dh2.character",
        "system": "dh2",
        "name": "Augustine Haake",
        "characteristics": {
          "ws": {
            "base": 31,
            "advances": 0,
            "modifiers": []
          },
          "bs": {
            "base": 43,
            "advances": 5,
            "modifiers": []
          },
          "s": {
            "base": 14,
            "advances": 4,
            "modifiers": []
          },
          "t": {
            "base": 57,
            "advances": 0,
            "modifiers": []
          },
          "ag": {
            "base": 52,
            "advances": 0,
            "modifiers": []
          },
          "int": {
            "base": 45,
            "advances": 5,
            "modifiers": []
          },
          "per": {
            "base": 43,
            "advances": 2,
            "modifiers": []
          },
          "wp": {
            "base": 61,
            "advances": 0,
            "modifiers": []
          },
          "fel": {
            "base": 9,
            "advances": 4,
            "modifiers": []
          }
        },
        "unnatural": {},
        "armour": {
          "head": 6,
          "body": 6,
          "leftArm": 6,
          "rightArm": 6,
          "leftLeg": 6,
          "rightLeg": 6
        },
        "wounds": {
          "critical": 0,
          "current": 10,
          "max": 10
        },
        "fate": {
          "current": 1,
          "max": 4
        },
        "fatigue": {
          "current": 0
        },
        "skills": {
          "Acrobatics": {
            "advances": 0
          },
          "Athletics": {
            "advances": 2
          },
          "Awareness": {
            "advances": 2
          },
          "Charm": {
            "advances": 0
          },
          "Command": {
            "advances": 0
          },
          "Commerce": {
            "advances": 1
          },
          "Common Lore": {
            "specialities": {
              "All": {
                "advances": 1
              }
            }
          },
          "Deceive": {
            "advances": 1
          },
          "Dodge": {
            "advances": 4
          },
          "Forbidden Lore": {
            "specialities": {
              "Archaeotech": {
                "advances": 1
              },
              "Heresy": {
                "advances": 1
              },
              "Inquisition": {
                "advances": 1
              },
              "Horus Heresy": {
                "advances": 1
              },
              "Eldar": {
                "advances": 1
              },
              "Daemonology": {
                "advances": 1
              },
              "Skaaldir Clans": {
                "advances": 1
              },
              "Machine Cult": {
                "advances": 1
              },
              "Vision of the Sixth Eye": {
                "advances": 1
              },
              "Geometry of the Right Hand": {
                "advances": 1
              }
            }
          },
          "Inquiry": {
            "advances": 0
          },
          "Interrogation": {
            "advances": 0
          },
          "Intimidate": {
            "advances": 0
          },
          "Linguistics": {
            "specialities": {
              "Binary": {
                "advances": 1
              },
              "Eldar": {
                "advances": 2
              },
              "Egarian": {
                "advances": 2
              }
            }
          },
          "Logic": {
            "advances": 1
          },
          "Medicae": {
            "advances": 1
          },
          "Navigate": {
            "specialities": {
              "Surface": {
                "advances": 1
              },
              "Stellar": {
                "advances": 2
              },
              "Warp": {
                "advances": 1
              }
            }
          },
          "Operate": {
            "specialities": {
              "Surface": {
                "advances": 1
              }
            }
          },
          "Parry": {
            "advances": 0
          },
          "Psyniscience": {
            "advances": 0
          },
          "Scholastic Lore": {
            "specialities": {
              "Numerology": {
                "advances": 2
              },
              "Occult": {
                "advances": 2
              },
              "Archaic": {
                "advances": 2
              },
              "Legend": {
                "advances": 2
              },
              "Myths of the Reach": {
                "advances": 2
              },
              "All Others": {
                "advances": 1
              }
            }
          },
          "Scrutiny": {
            "advances": 1
          },
          "Security": {
            "advances": 4
          },
          "Sleight of Hand": {
            "advances": 0
          },
          "Stealth": {
            "advances": 1
          },
          "Survival": {
            "advances": 1
          },
          "Tech-Use": {
            "advances": 4
          },
          "Trade": {
            "specialities": {
              "Linguist": {
                "advances": 2
              }
            }
          }
        },
        "xp": {
          "total": 37e3,
          "ledger": [
            {
              "name": "Mighty Shot",
              "cost": 600,
              "source": "Creation"
            },
            {
              "name": "Target Selection",
              "cost": 400,
              "source": "Creation"
            },
            {
              "name": "Subversive Programming",
              "cost": 200,
              "source": "Creation"
            },
            {
              "name": "Whispers of Samadhi",
              "cost": 450,
              "source": "Creation"
            },
            {
              "name": "Cogs Within Cogs",
              "cost": 400,
              "source": "Creation"
            },
            {
              "name": "Ballistics 1",
              "cost": 100,
              "source": "Creation"
            },
            {
              "name": "Ballistics 2",
              "cost": 250,
              "source": "Creation"
            },
            {
              "name": "Ballistics 3",
              "cost": 500,
              "source": "Creation"
            },
            {
              "name": "Toughness 1",
              "cost": 500,
              "source": "Creation"
            },
            {
              "name": "Agility 1",
              "cost": 250,
              "source": "Creation"
            },
            {
              "name": "Intelligence 1",
              "cost": 100,
              "source": "Creation"
            },
            {
              "name": "Willpower 1",
              "cost": 250,
              "source": "Creation"
            },
            {
              "name": "Awareness 1",
              "cost": 200,
              "source": "Creation"
            },
            {
              "name": "Tech Use 1",
              "cost": 100,
              "source": "Creation"
            },
            {
              "name": "Tech Use 2",
              "cost": 250,
              "source": "Creation"
            },
            {
              "name": "Deceive 1",
              "cost": 300,
              "source": "Creation"
            },
            {
              "name": "Dodge 1",
              "cost": 300,
              "source": "Creation"
            },
            {
              "name": "Linguistics: Binary 1",
              "cost": 100,
              "source": "Creation"
            },
            {
              "name": "Linguistics: Eldar 1",
              "cost": 100,
              "source": "Creation"
            },
            {
              "name": "Security 1",
              "cost": 100,
              "source": "Creation"
            },
            {
              "name": "Scholastic: Legend",
              "cost": 250,
              "source": "Creation"
            },
            {
              "name": "Scholastic:Occult",
              "cost": 250,
              "source": "Creation"
            },
            {
              "name": "Scholastic: Archaic",
              "cost": 250,
              "source": "Creation"
            },
            {
              "name": "Deathdealer",
              "cost": 400,
              "source": "Recent"
            },
            {
              "name": "Quickdraw",
              "cost": 300,
              "source": "Recent"
            },
            {
              "name": "Jaded",
              "cost": 300,
              "source": "Recent"
            },
            {
              "name": "Weapon Tech",
              "cost": 200,
              "source": "Recent"
            },
            {
              "name": "Tech Use 3",
              "cost": 300,
              "source": "Recent"
            },
            {
              "name": "Logic 1",
              "cost": 100,
              "source": "Recent"
            },
            {
              "name": "Forbidden Lore Eldar",
              "cost": 100,
              "source": "5/12/2018"
            },
            {
              "name": "Agility 2",
              "cost": 500,
              "source": "5/12/2018"
            },
            {
              "name": "Tech Use 4",
              "cost": 400,
              "source": "5/12/2018"
            },
            {
              "name": "Linguistics Eldar 2",
              "cost": 300,
              "source": "5/12/2018"
            },
            {
              "name": "Dodge 2",
              "cost": 600,
              "source": "12/31/2018"
            },
            {
              "name": "Constant Vigilance",
              "cost": 450,
              "source": "12/31/2018"
            },
            {
              "name": "Awareness 2",
              "cost": 400,
              "source": "12/31/2018"
            },
            {
              "name": "Mechadendrite Use?",
              "cost": 300,
              "source": "12/31/2018"
            },
            {
              "name": "Deny the Witch",
              "cost": 450,
              "source": "12/31/2018"
            },
            {
              "name": "Intelligence 2",
              "cost": 250,
              "source": "12/31/2018"
            },
            {
              "name": "Intelligence 3",
              "cost": 500,
              "source": "12/31/2018"
            },
            {
              "name": "Navigate Stellar",
              "cost": 200,
              "source": "12/31/2018"
            },
            {
              "name": "Perception 1",
              "cost": 250,
              "source": "12/31/2018"
            },
            {
              "name": "Hard Target",
              "cost": 600,
              "source": "12/31/2018"
            },
            {
              "name": "Ballistics 4",
              "cost": 750,
              "source": "12/31/2018"
            },
            {
              "name": "Intelligence 4",
              "cost": 750,
              "source": "Proposed 6/28/19"
            },
            {
              "name": "Linguistics Egarian 1",
              "cost": 100,
              "source": "Proposed 6/28/19"
            },
            {
              "name": "Navigate Surface 1",
              "cost": 200,
              "source": "Proposed 6/28/19"
            },
            {
              "name": "Navigate Warp 1",
              "cost": 200,
              "source": "Proposed 6/28/19"
            },
            {
              "name": "Stealth 1",
              "cost": 300,
              "source": "Proposed 6/28/19"
            },
            {
              "name": "Athletics 1",
              "cost": 200,
              "source": "Proposed 6/28/19"
            },
            {
              "name": "Commerce 1",
              "cost": 100,
              "source": "Proposed 6/28/19"
            },
            {
              "name": "Dodge 3",
              "cost": 900,
              "source": "Proposed 6/28/19"
            },
            {
              "name": "Trade Linguist 2",
              "cost": 200,
              "source": "Proposed 6/28/19"
            },
            {
              "name": "Willpower 2",
              "cost": 500,
              "source": "Proposed 6/28/19"
            },
            {
              "name": "Scholastic Lore Numerology 2",
              "cost": 200,
              "source": "Proposed 6/28/19"
            },
            {
              "name": "Forbidden Lore Daemonology 1",
              "cost": 0,
              "source": "Proposed 6/28/19"
            },
            {
              "name": "Luminen Shield",
              "cost": 450,
              "source": "Proposed 6/28/19"
            },
            {
              "name": "Luminen Barrier",
              "cost": 600,
              "source": "Proposed 6/28/19"
            },
            {
              "name": "Resistance: Psychic Powers",
              "cost": 600,
              "source": "Proposed 6/28/19"
            },
            {
              "name": "Strong Minded",
              "cost": 450,
              "source": "3/29/2020"
            },
            {
              "name": "Scrutiny 1",
              "cost": 100,
              "source": "4/19/2020"
            },
            {
              "name": "Intelligence 5",
              "cost": 1250,
              "source": "4/19/2020"
            },
            {
              "name": "Navigate: Stellar 2",
              "cost": 400,
              "source": "8/4/2020"
            },
            {
              "name": "Scholastic Lore: Anatomy unto Forbidden Lore: Mutants",
              "cost": 200,
              "source": "8/4/2020"
            },
            {
              "name": "Dodge 4",
              "cost": 1200,
              "source": "11/15/2020"
            },
            {
              "name": "Toughness 2 & 3",
              "cost": 1750,
              "source": "5/2/2021"
            },
            {
              "name": "FL: Machine Cult 1",
              "cost": 100,
              "source": "5/2/2021"
            },
            {
              "name": "Security 2",
              "cost": 200,
              "source": "5/2/2021"
            },
            {
              "name": "Sound Const",
              "cost": 300,
              "source": "5/2/2021"
            },
            {
              "name": "Operate Surface 1",
              "cost": 300,
              "source": "5/2/2021"
            },
            {
              "name": "Heavy Weapon Training",
              "cost": 200,
              "source": "5/2/2021"
            },
            {
              "name": "Scholastic Lore: Myths of the Reach 2 unto FL Skaaldir Clans 1",
              "cost": 200,
              "source": "5/2/2021"
            },
            {
              "name": "Linguistics Egarian 2",
              "cost": 200,
              "source": "5/2/2021"
            },
            {
              "name": "Security 3",
              "cost": 300,
              "source": "5/2/2021"
            },
            {
              "name": "Operate Surface 1",
              "cost": 300,
              "source": "10/16/2022"
            },
            {
              "name": "Linguistics Egarian 2",
              "cost": 200,
              "source": "10/16/2022"
            },
            {
              "name": "Security 3",
              "cost": 300,
              "source": "10/16/2022"
            },
            {
              "name": "Security 4",
              "cost": 400,
              "source": "10/16/2022"
            },
            {
              "name": "Ballistics 5",
              "cost": 1250,
              "source": "12/29/2022"
            },
            {
              "name": "Willpower 3",
              "cost": 750,
              "source": "12/29/2022"
            },
            {
              "name": "Egarian Mentat",
              "cost": 100,
              "source": "8/4/2024"
            },
            {
              "name": "Slip the Bounded Realm",
              "cost": 200,
              "source": "8/4/2024"
            },
            {
              "name": "See the Unseen Worlds",
              "cost": 200,
              "source": "8/4/2024"
            },
            {
              "name": "Rapid Reload",
              "cost": 600,
              "source": "8/4/2024"
            },
            {
              "name": "Survical 1",
              "cost": 200,
              "source": "8/4/2024"
            },
            {
              "name": "Athletics 2",
              "cost": 400,
              "source": "8/4/2024"
            },
            {
              "name": "Medicae 1",
              "cost": 200,
              "source": "12/16/2024"
            },
            {
              "name": "Inescapable Attack",
              "cost": 300,
              "source": "12/16/2024"
            },
            {
              "name": "Perception 2",
              "cost": 500,
              "source": "12/16/2024"
            },
            {
              "name": "Agility 3",
              "cost": 750,
              "source": "12/16/2024"
            },
            {
              "name": "FL: Path of the Left Hand",
              "cost": 0,
              "source": "12/16/2024"
            },
            {
              "name": "Willpower 4",
              "cost": 1e3,
              "source": "10/5/2025"
            },
            {
              "name": "Toughness 4",
              "cost": 1500,
              "source": "10/5/2025"
            },
            {
              "name": "FL: Knights of Titan",
              "cost": 100,
              "source": "10/5/2025"
            },
            {
              "name": "FL: Eldar 2",
              "cost": 200,
              "source": "10/5/2025"
            },
            {
              "name": "FL: Drukhari",
              "cost": 100,
              "source": "10/5/2025"
            },
            {
              "name": "FL: Egarian Artifice",
              "cost": 100,
              "source": "10/5/2025"
            }
          ],
          "spent": 35950
        },
        "aptitudes": [
          {
            "name": "Knowledge",
            "source": "Homeworld"
          },
          {
            "name": "Finesse",
            "source": "BG"
          },
          {
            "name": "Intelligence",
            "source": "Role"
          },
          {
            "name": "Ballistic Skill*",
            "source": "Role"
          },
          {
            "name": "Perception",
            "source": "Role"
          },
          {
            "name": "Tech",
            "source": "Role"
          },
          {
            "name": "Willpower",
            "source": "Role"
          }
        ],
        "tarot": {},
        "psy": {
          "rating": 0,
          "class": "none",
          "sustained": 0
        },
        "psychicPowers": [],
        "insanity": {
          "points": 40,
          "disorders": []
        },
        "corruption": {
          "points": 9,
          "malignancies": [],
          "mutations": []
        },
        "criticalInjuries": [],
        "amputations": [],
        "talents": [
          "Clues from Crowds",
          "Enemy(Ordos Xenos)",
          "Infused Knowledge",
          "Subversive Programming",
          "Cogs within Cogs",
          "Whispers of Samhadi",
          "Cold-Trader",
          "Peer(Eldar)",
          "Sprint",
          "Target Selection",
          "Mighty Shot",
          "Deathdealer",
          "Quick Draw",
          "Jaded",
          "Weapon Tech",
          "Peer: Ogryn",
          "Plasma Weapon Training",
          "Constant Vigilance",
          "Mechadendrite Use",
          "Deny the Witch",
          "Hard Target",
          "3 WP",
          "Luminen Shield",
          "Luminen Barrier",
          "Strong Minded",
          "Resistance: Psychic Powers",
          "Insanity Bonus",
          "Rapid Reload",
          "Slip the Bouded Realm",
          "See The Unseen Worlds"
        ],
        "traits": [],
        "conditions": [],
        "circumstances": [],
        "weapons": [
          {
            "name": "Shuriken Catapult",
            "class": "basic",
            "damage": "1d10+4",
            "pen": 3,
            "damageType": "Rending",
            "qualities": [
              "Razor-Sharp",
              "Reliable"
            ],
            "craftsmanship": "Common",
            "rof": {
              "single": true,
              "burst": 3,
              "full": 10
            },
            "clip": {
              "max": 120,
              "value": 120
            }
          },
          {
            "name": "Archangel MkII",
            "class": "basic",
            "damage": "1d10+6",
            "pen": 6,
            "damageType": "Energy",
            "qualities": [
              "Maximal",
              "Proven(3)",
              "Recharge",
              "Vengeful(9)"
            ],
            "craftsmanship": "Best",
            "rof": {
              "single": true,
              "burst": 2,
              "full": 0
            },
            "clip": {
              "max": 10,
              "value": 10
            }
          },
          {
            "name": "Culling",
            "class": "basic",
            "damage": "1d10+5",
            "pen": 4,
            "damageType": "Rending",
            "qualities": [
              "Reliable",
              "Razor-Sharp",
              "Toxic (4)"
            ],
            "craftsmanship": "Common",
            "rof": {
              "single": true,
              "burst": 0,
              "full": 8
            },
            "clip": {
              "max": 80,
              "value": 80
            }
          }
        ],
        "armourItems": [],
        "gear": [
          {
            "name": "3 Smoke Grenades",
            "equipped": true,
            "quantity": 3,
            "weight": 0.5
          },
          {
            "name": "Bionic Arm (Right)",
            "equipped": true
          },
          {
            "name": "Voidstalker Cloak",
            "equipped": true
          },
          {
            "name": "Praetor Armour",
            "equipped": true,
            "weight": 16
          },
          {
            "name": "Badass Crystal Servo Skull",
            "equipped": true
          },
          {
            "name": "Filtration Plugs",
            "equipped": true
          },
          {
            "name": "Dataslate(s)",
            "equipped": true
          },
          {
            "name": "Stablight",
            "equipped": true,
            "weight": 0.5
          },
          {
            "name": "Bionic Legs (Good)",
            "equipped": true
          },
          {
            "name": "Archaeotech Prey-Sense Goggles Best Quality, Potent",
            "equipped": true,
            "weight": 0.5
          },
          {
            "name": "Sneasel, Bulbasaur, Heracross Prisons",
            "equipped": true,
            "weight": 3
          },
          {
            "name": "Alien Multi-Key?",
            "equipped": true
          },
          {
            "name": "Grappnel and line",
            "equipped": true,
            "weight": 2
          },
          {
            "name": "4 Krak Grenades",
            "equipped": true,
            "quantity": 4
          },
          {
            "name": "Best Q Bionic Eyes",
            "equipped": true
          },
          {
            "name": "Clip and Drop Harness",
            "equipped": true,
            "weight": 2
          },
          {
            "name": '"Welcome to Icetown" Keychain',
            "equipped": true
          },
          {
            "name": "Enclaver Armor",
            "equipped": true
          },
          {
            "name": "Pict Recorder",
            "equipped": true
          },
          {
            "name": "VOX Unit [Party]",
            "equipped": true
          },
          {
            "name": "Scroll in tube from Skaaldir dude",
            "equipped": false
          },
          {
            "name": "6 Eldar Books",
            "equipped": false,
            "quantity": 6
          },
          {
            "name": "Eldar Staff",
            "equipped": false
          },
          {
            "name": "Eldar Wraithbone dirk",
            "equipped": false
          },
          {
            "name": "Eldar book Parchment notebook",
            "equipped": false
          },
          {
            "name": "V-old Bolt-Action Rifle",
            "equipped": false
          },
          {
            "name": 'AEGARYAN BOOK FROM "THE MOUNTAIN", "Loops 1: The Great Forging"',
            "equipped": false
          },
          {
            "name": "Eldar book Parchment notebook",
            "equipped": false
          },
          {
            "name": "Enforcer Light Carapace (5 all)",
            "equipped": false
          },
          {
            "name": "Pict Recorder",
            "equipped": false
          },
          {
            "name": 'Eldar Tarot Card "Indulgence"',
            "equipped": false
          },
          {
            "name": "dead inquisitor Stefan's ciphered notebook",
            "equipped": false
          },
          {
            "name": "Mineral Badge",
            "equipped": false
          },
          {
            "name": "Shuriken Catapult",
            "equipped": false
          },
          {
            "name": "Leaf Stone",
            "equipped": false
          },
          {
            "name": "Militarum Tempestus Carapace",
            "equipped": false
          },
          {
            "name": "Transparent Red crystal from archivist's workshop",
            "equipped": false
          }
        ],
        "field": {
          "rating": 0,
          "overloadMax": 0
        },
        "source": {
          "adapter": "xlsx-campaign-v3",
          "file": "Augustine Haake.xlsx",
          "importedAt": "2026-07-12T00:48:02.259Z",
          "unmapped": [
            "armour is the STATS scalar applied to all locations",
            "armour worn as items (the STATS AP scalar is the flat armour block)",
            "house content (Dramatic Moments, custom traits)",
            "weapon trainings"
          ]
        }
      }
    },
    {
      "id": "baron-talvdin-hourace-horp",
      "name": "Baron Talvdin Hourace Horp",
      "doc": {
        "schemaVersion": 3,
        "kind": "dh2.character",
        "system": "dh2",
        "name": "Baron Talvdin Hourace Horp",
        "characteristics": {
          "ws": {
            "base": 66,
            "advances": 0,
            "modifiers": []
          },
          "bs": {
            "base": 40,
            "advances": 0,
            "modifiers": []
          },
          "s": {
            "base": 30,
            "advances": 4,
            "modifiers": []
          },
          "t": {
            "base": 56,
            "advances": 1,
            "modifiers": []
          },
          "ag": {
            "base": 18,
            "advances": 5,
            "modifiers": []
          },
          "int": {
            "base": 36,
            "advances": 0,
            "modifiers": []
          },
          "per": {
            "base": 46,
            "advances": 4,
            "modifiers": []
          },
          "wp": {
            "base": 62,
            "advances": 0,
            "modifiers": []
          },
          "fel": {
            "base": 24,
            "advances": 4,
            "modifiers": []
          }
        },
        "unnatural": {},
        "armour": {
          "head": 6,
          "body": 6,
          "leftArm": 6,
          "rightArm": 6,
          "leftLeg": 6,
          "rightLeg": 6
        },
        "wounds": {
          "critical": 0,
          "current": 10,
          "max": 10
        },
        "fate": {
          "current": 5,
          "max": 6
        },
        "fatigue": {
          "current": 0
        },
        "skills": {
          "Acrobatics": {
            "advances": 0
          },
          "Athletics": {
            "advances": 0
          },
          "Awareness": {
            "advances": 0
          },
          "Charm": {
            "advances": 4
          },
          "Command": {
            "advances": 0
          },
          "Commerce": {
            "advances": 0
          },
          "Common Lore": {
            "specialities": {
              "Underworld": {
                "advances": 0
              }
            }
          },
          "Deceive": {
            "advances": 1
          },
          "Dodge": {
            "advances": 2
          },
          "Forbidden Lore": {
            "specialities": {
              "The Warp": {
                "advances": 1,
                "modifiers": [
                  {
                    "value": 5,
                    "source": "sheet Misc column"
                  }
                ]
              },
              "Daemonology": {
                "advances": 0
              }
            }
          },
          "Inquiry": {
            "advances": 0
          },
          "Interrogation": {
            "advances": 0
          },
          "Intimidate": {
            "advances": 0
          },
          "Linguistics": {
            "specialities": {}
          },
          "Logic": {
            "advances": 0
          },
          "Medicae": {
            "advances": 0
          },
          "Navigate": {
            "specialities": {}
          },
          "Operate": {
            "specialities": {}
          },
          "Parry": {
            "advances": 0
          },
          "Psyniscience": {
            "advances": 4
          },
          "Scholastic Lore": {
            "specialities": {}
          },
          "Scrutiny": {
            "advances": 0
          },
          "Security": {
            "advances": 0
          },
          "Sleight of Hand": {
            "advances": 1
          },
          "Stealth": {
            "advances": 1,
            "modifiers": [
              {
                "value": 30,
                "source": "sheet Misc column"
              }
            ]
          },
          "Survival": {
            "advances": 0
          },
          "Tech-Use": {
            "advances": 0
          }
        },
        "xp": {
          "total": 3e4,
          "ledger": [],
          "spent": 29900
        },
        "aptitudes": [
          {
            "name": "Weapon Skill",
            "source": "Homeworld"
          },
          {
            "name": "Psyker",
            "source": "BG*"
          },
          {
            "name": "Defense",
            "source": "Role"
          },
          {
            "name": "Intelligence",
            "source": "Role"
          },
          {
            "name": "Knowledge",
            "source": "Role"
          },
          {
            "name": "Perception",
            "source": "Role"
          },
          {
            "name": "Willpower",
            "source": "Role"
          }
        ],
        "tarot": {},
        "psy": {
          "rating": 8,
          "class": "bound",
          "sustained": 0
        },
        "psychicPowers": [
          {
            "name": "Warp Perception",
            "equipped": true,
            "discipline": "Div"
          },
          {
            "name": "Prescience",
            "equipped": true,
            "discipline": "Div"
          },
          {
            "name": "Forboding",
            "equipped": true,
            "discipline": "Div"
          },
          {
            "name": "Forewarning",
            "equipped": true,
            "discipline": "Div"
          },
          {
            "name": "Scrier's Gaze",
            "equipped": true,
            "discipline": "Div"
          },
          {
            "name": "Precognition",
            "equipped": true,
            "discipline": "Div"
          },
          {
            "name": "Winding Fate",
            "equipped": true,
            "discipline": "Div"
          },
          {
            "name": "Perfect Timing",
            "equipped": true,
            "discipline": "Div"
          },
          {
            "name": "Erasure",
            "equipped": true,
            "discipline": "Telepath"
          },
          {
            "name": "Hallucination",
            "equipped": true,
            "discipline": "Telepath"
          },
          {
            "name": "Dominate",
            "equipped": true,
            "discipline": "Telepath"
          },
          {
            "name": "Telepathic Link",
            "equipped": true,
            "discipline": "Telepath"
          },
          {
            "name": "Invisibility",
            "equipped": true,
            "discipline": "Telepath"
          },
          {
            "name": "Terrify",
            "equipped": true,
            "discipline": "Telepath"
          },
          {
            "name": "Psychic Shriek",
            "equipped": true,
            "discipline": "Telepath"
          },
          {
            "name": "Puppet Master",
            "equipped": true,
            "discipline": "Telepath"
          },
          {
            "name": "Invigorate",
            "equipped": true,
            "discipline": "Biomancy"
          },
          {
            "name": "Smite",
            "equipped": true,
            "discipline": "Biomancy"
          },
          {
            "name": "Shape Flesh",
            "equipped": true,
            "discipline": "Biomancy"
          },
          {
            "name": "Iron Arm",
            "equipped": true,
            "discipline": "Biomancy"
          },
          {
            "name": "Warp Speed",
            "equipped": true,
            "discipline": "Biomancy"
          },
          {
            "name": "Enfeeble",
            "equipped": true,
            "discipline": "Biomancy"
          },
          {
            "name": "Life Leech",
            "equipped": true,
            "discipline": "Biomancy"
          },
          {
            "name": "Hemmorage",
            "equipped": true,
            "discipline": "Biomancy"
          },
          {
            "name": "Endurance",
            "equipped": true,
            "discipline": "Biomancy"
          }
        ],
        "insanity": {
          "points": 9,
          "disorders": [
            "Phobia (Daemons)"
          ]
        },
        "corruption": {
          "points": 10,
          "malignancies": [],
          "mutations": []
        },
        "criticalInjuries": [],
        "amputations": [],
        "talents": [
          "Enemy Slaanesh"
        ],
        "traits": [],
        "conditions": [],
        "circumstances": [],
        "weapons": [
          {
            "name": "Laspistol",
            "class": "basic",
            "damage": "1d10+2",
            "pen": 0,
            "damageType": "Energy",
            "qualities": [
              "Reliable"
            ],
            "craftsmanship": "Common",
            "rof": {
              "single": true,
              "burst": 2,
              "full": 0
            },
            "clip": {
              "max": 30,
              "value": 30
            }
          },
          {
            "name": "Collapsable Staff",
            "class": "melee",
            "damage": "1d10",
            "pen": 0,
            "damageType": "Impact",
            "qualities": [
              "Balanced"
            ],
            "craftsmanship": "Common",
            "rof": {
              "single": true,
              "burst": 0,
              "full": 0
            },
            "sbMultiplier": 1
          }
        ],
        "armourItems": [],
        "gear": [
          {
            "name": "Laspistol",
            "equipped": true
          },
          {
            "name": "Collapsable Staff",
            "equipped": true
          },
          {
            "name": "Holo-guard Armor",
            "equipped": true
          },
          {
            "name": "Iron Lantern - Psy Focus (+10 Psy)",
            "equipped": true
          },
          {
            "name": "Lho-Sticks",
            "equipped": true
          },
          {
            "name": "1 Black Fast Suit",
            "equipped": true,
            "quantity": 1
          },
          {
            "name": "Armament Belts (6 cylinder clips 3 grenades)",
            "equipped": true
          },
          {
            "name": "Battered Hilt",
            "equipped": true
          },
          {
            "name": "Red Dawn the Fhaisorr",
            "equipped": true
          },
          {
            "name": "Eye of Lokhir (Spyglass)",
            "equipped": true
          },
          {
            "name": "Nightsky Robe +30 to Stealth tests.",
            "equipped": true
          },
          {
            "name": "Corpse Starch Ration",
            "equipped": true
          },
          {
            "name": "Coppa' Channeling Rod",
            "equipped": true
          },
          {
            "name": "Void Suit",
            "equipped": true
          }
        ],
        "field": {
          "rating": 0,
          "overloadMax": 0
        },
        "source": {
          "adapter": "xlsx-campaign-v3",
          "file": "Baron Talvdin Horp of Grizdek.xlsx",
          "importedAt": "2026-07-12T00:48:03.352Z",
          "unmapped": [
            "armour is the STATS scalar applied to all locations",
            "armour worn as items (the STATS AP scalar is the flat armour block)",
            "house content (Dramatic Moments, custom traits)",
            "weapon trainings"
          ]
        }
      }
    },
    {
      "id": "gnaeus",
      "name": "Gnaeus",
      "doc": {
        "schemaVersion": 3,
        "kind": "dh2.character",
        "system": "dh2",
        "name": "Gnaeus",
        "characteristics": {
          "ws": {
            "base": 27,
            "advances": 0,
            "modifiers": []
          },
          "bs": {
            "base": 35,
            "advances": 2,
            "modifiers": []
          },
          "s": {
            "base": 22,
            "advances": 2,
            "modifiers": []
          },
          "t": {
            "base": 26,
            "advances": 1,
            "modifiers": []
          },
          "ag": {
            "base": 55,
            "advances": 0,
            "modifiers": []
          },
          "int": {
            "base": 34,
            "advances": 4,
            "modifiers": []
          },
          "per": {
            "base": 37,
            "advances": 1,
            "modifiers": []
          },
          "wp": {
            "base": 36,
            "advances": 0,
            "modifiers": []
          },
          "fel": {
            "base": 34,
            "advances": 0,
            "modifiers": []
          }
        },
        "unnatural": {},
        "armour": {
          "head": 0,
          "body": 0,
          "leftArm": 0,
          "rightArm": 0,
          "leftLeg": 0,
          "rightLeg": 0
        },
        "wounds": {
          "critical": 0,
          "current": 13,
          "max": 13
        },
        "fate": {
          "current": 3,
          "max": 3
        },
        "fatigue": {
          "current": 0
        },
        "skills": {
          "Acrobatics": {
            "advances": 1
          },
          "Athletics": {
            "advances": 1
          },
          "Awareness": {
            "advances": 2,
            "modifiers": [
              {
                "value": 30,
                "source": "sheet Misc column"
              }
            ]
          },
          "Charm": {
            "advances": 1
          },
          "Command": {
            "advances": 0
          },
          "Commerce": {
            "advances": 1
          },
          "Common Lore": {
            "specialities": {
              "Mech-Corps": {
                "advances": 1,
                "modifiers": [
                  {
                    "value": 20,
                    "source": "sheet Misc column"
                  }
                ]
              },
              "Marian CN": {
                "advances": 2,
                "modifiers": [
                  {
                    "value": 20,
                    "source": "sheet Misc column"
                  }
                ]
              },
              "All": {
                "advances": 1,
                "modifiers": [
                  {
                    "value": 20,
                    "source": "sheet Misc column"
                  }
                ]
              }
            }
          },
          "Deceive": {
            "advances": 0
          },
          "Dodge": {
            "advances": 2
          },
          "Forbidden Lore": {
            "specialities": {
              "Orks": {
                "advances": 2,
                "modifiers": [
                  {
                    "value": 20,
                    "source": "sheet Misc column"
                  }
                ]
              },
              "Eldar": {
                "advances": 1,
                "modifiers": [
                  {
                    "value": 20,
                    "source": "sheet Misc column"
                  }
                ]
              },
              "Egarian Artifice": {
                "advances": 1,
                "modifiers": [
                  {
                    "value": 20,
                    "source": "sheet Misc column"
                  }
                ]
              }
            }
          },
          "Inquiry": {
            "advances": 0
          },
          "Interrogation": {
            "advances": 0
          },
          "Intimidate": {
            "advances": 0,
            "characteristic": "wp"
          },
          "Linguistics": {
            "specialities": {}
          },
          "Logic": {
            "advances": 1,
            "modifiers": [
              {
                "value": 30,
                "source": "sheet Misc column"
              }
            ]
          },
          "Medicae": {
            "advances": 1,
            "modifiers": [
              {
                "value": 10,
                "source": "sheet Misc column"
              }
            ]
          },
          "Navigate": {
            "specialities": {
              "Surface": {
                "advances": 1
              },
              "Stellar": {
                "advances": 1
              },
              "Warp": {
                "advances": 0
              }
            }
          },
          "Operate": {
            "specialities": {
              "Aeronautica": {
                "advances": 0
              },
              "Surface": {
                "advances": 1
              },
              "Voidship": {
                "advances": 2
              }
            }
          },
          "Parry": {
            "advances": 0
          },
          "Psyniscience": {
            "advances": 0
          },
          "Scholastic Lore": {
            "specialities": {
              "All": {
                "advances": 1,
                "modifiers": [
                  {
                    "value": 30,
                    "source": "sheet Misc column"
                  }
                ]
              },
              "Marian Houses": {
                "advances": 2,
                "modifiers": [
                  {
                    "value": 20,
                    "source": "sheet Misc column"
                  }
                ]
              }
            }
          },
          "Scrutiny": {
            "advances": 1
          },
          "Security": {
            "advances": 2,
            "modifiers": [
              {
                "value": 30,
                "source": "sheet Misc column"
              }
            ]
          },
          "Sleight of Hand": {
            "advances": 0
          },
          "Stealth": {
            "advances": 1,
            "modifiers": [
              {
                "value": 20,
                "source": "sheet Misc column"
              }
            ]
          },
          "Survival": {
            "advances": 1
          },
          "Tech-Use": {
            "advances": 4,
            "modifiers": [
              {
                "value": 10,
                "source": "sheet Misc column"
              }
            ]
          }
        },
        "xp": {
          "total": 18500,
          "ledger": [
            {
              "name": "0",
              "cost": 1,
              "source": "Remaining"
            }
          ],
          "spent": 18500
        },
        "aptitudes": [
          {
            "name": "Perception",
            "source": "Homeworld"
          },
          {
            "name": "Tech",
            "source": "Background"
          },
          {
            "name": "Intelligence",
            "source": "Role"
          },
          {
            "name": "Knowledge",
            "source": "Role"
          },
          {
            "name": "Willpower",
            "source": "Role"
          },
          {
            "name": "Agility",
            "source": "Role (Dup)"
          },
          {
            "name": "Finesse",
            "source": "Role (Dup)"
          }
        ],
        "tarot": {},
        "psy": {
          "rating": 0,
          "class": "none",
          "sustained": 0
        },
        "psychicPowers": [],
        "insanity": {
          "points": 3,
          "disorders": []
        },
        "corruption": {
          "points": 0,
          "malignancies": [],
          "mutations": []
        },
        "criticalInjuries": [],
        "amputations": [],
        "talents": [
          "Clues from the Crowds",
          "Infused Knowledge",
          "Divine Protection",
          "Technical Knock",
          "Step Aside",
          "Jaded",
          "Quick Draw",
          "Spotter",
          "Grenadier",
          "Sprint",
          "Hatred (Orks)",
          "Hotshot Pilot",
          "Push the Limit",
          "Nowhere to Hide",
          "Inescapable Attack",
          "Rapid Reload"
        ],
        "traits": [],
        "conditions": [],
        "circumstances": [],
        "weapons": [
          {
            "name": "Exterminator Pistol (2x)",
            "class": "basic",
            "damage": "1d10+5",
            "pen": 1,
            "damageType": "Energy",
            "qualities": [
              "Flame",
              "Spray",
              "Felling (2)"
            ],
            "craftsmanship": "Common",
            "rof": {
              "single": true,
              "burst": 0,
              "full": 0
            },
            "clip": {
              "max": 2,
              "value": 2
            }
          },
          {
            "name": "Midnight Essense",
            "class": "basic",
            "damage": "2d10+14",
            "pen": 5,
            "damageType": "Energy",
            "qualities": [
              "Heavy",
              "Lance"
            ],
            "craftsmanship": "Best",
            "rof": {
              "single": true,
              "burst": 0,
              "full": 0
            },
            "clip": {
              "max": 20,
              "value": 20
            }
          },
          {
            "name": "Darloth Chain Cannon (Not Carried)",
            "class": "basic",
            "damage": "1d10+5",
            "pen": 3,
            "damageType": "Impact",
            "qualities": [
              "Storm",
              "Tearing"
            ],
            "craftsmanship": "Best",
            "rof": {
              "single": false,
              "burst": 0,
              "full": 0
            },
            "clip": {
              "max": 80,
              "value": 80
            }
          },
          {
            "name": "Lascutter",
            "class": "basic",
            "damage": "2d10+10",
            "pen": 12,
            "damageType": "Energy",
            "qualities": [
              "Melta"
            ],
            "craftsmanship": "Common",
            "rof": {
              "single": true,
              "burst": 0,
              "full": 0
            },
            "clip": {
              "max": 5,
              "value": 5
            }
          }
        ],
        "armourItems": [],
        "gear": [
          {
            "name": "Exterminator x2",
            "equipped": true
          },
          {
            "name": "Lascutter",
            "equipped": true
          },
          {
            "name": "Midnight Essense",
            "equipped": true
          },
          {
            "name": "Darloth Chain Cannon",
            "equipped": true
          },
          {
            "name": "Militarium Tempestus Carapace",
            "equipped": true
          },
          {
            "name": "Micro-bead",
            "equipped": true
          },
          {
            "name": "Photo-Visor",
            "equipped": true
          },
          {
            "name": "Chrono",
            "equipped": true
          },
          {
            "name": "Chamoleoline Cloak",
            "equipped": true
          },
          {
            "name": "Rebreather",
            "equipped": true
          },
          {
            "name": "Magboots",
            "equipped": true
          },
          {
            "name": "Filtration Plugs",
            "equipped": true
          },
          {
            "name": "Void Suit",
            "equipped": true
          },
          {
            "name": "Demolition Kit",
            "equipped": true
          },
          {
            "name": "Breachman's Kit",
            "equipped": true
          },
          {
            "name": "Medi-Kit",
            "equipped": true
          },
          {
            "name": "Dataslate",
            "equipped": true
          },
          {
            "name": "Signal Jammer",
            "equipped": true
          },
          {
            "name": "Comm Leech",
            "equipped": true
          },
          {
            "name": "Pict Recorder",
            "equipped": true
          },
          {
            "name": "Combi-Tool",
            "equipped": true
          },
          {
            "name": "Multikey",
            "equipped": true
          },
          {
            "name": "Clip/Drop-Harness",
            "equipped": true
          },
          {
            "name": "Grapnel & Line",
            "equipped": true
          },
          {
            "name": "Recaf",
            "equipped": true
          },
          {
            "name": "Stimm (6; in Medkit)",
            "equipped": true
          },
          {
            "name": "Glow-Globe",
            "equipped": true
          }
        ],
        "field": {
          "rating": 0,
          "overloadMax": 0
        },
        "source": {
          "adapter": "xlsx-campaign-v3",
          "file": "Gnaeus.xlsx",
          "importedAt": "2026-07-12T00:48:02.624Z",
          "unmapped": [
            "armour worn as items (the STATS AP scalar is the flat armour block)",
            "house content (Dramatic Moments, custom traits)",
            "weapon trainings"
          ]
        }
      }
    },
    {
      "id": "harys-abaoth",
      "name": "Harys Abaoth",
      "doc": {
        "schemaVersion": 3,
        "kind": "dh2.character",
        "system": "dh2",
        "name": "Harys Abaoth",
        "characteristics": {
          "ws": {
            "base": 48,
            "advances": 0,
            "modifiers": []
          },
          "bs": {
            "base": 32,
            "advances": 0,
            "modifiers": []
          },
          "s": {
            "base": 20,
            "advances": 2,
            "modifiers": []
          },
          "t": {
            "base": 13,
            "advances": 4,
            "modifiers": []
          },
          "ag": {
            "base": 28,
            "advances": 3,
            "modifiers": []
          },
          "int": {
            "base": 42,
            "advances": 2,
            "modifiers": []
          },
          "per": {
            "base": 38,
            "advances": 2,
            "modifiers": []
          },
          "wp": {
            "base": 57,
            "advances": 0,
            "modifiers": []
          },
          "fel": {
            "base": 60,
            "advances": 0,
            "modifiers": []
          }
        },
        "unnatural": {},
        "armour": {
          "head": 0,
          "body": 0,
          "leftArm": 0,
          "rightArm": 0,
          "leftLeg": 0,
          "rightLeg": 0
        },
        "wounds": {
          "critical": 0,
          "current": 11,
          "max": 11
        },
        "fate": {
          "current": 7,
          "max": 7
        },
        "fatigue": {
          "current": 2
        },
        "skills": {
          "Acrobatics": {
            "advances": 1
          },
          "Athletics": {
            "advances": 1
          },
          "Awareness": {
            "advances": 2
          },
          "Charm": {
            "advances": 3
          },
          "Command": {
            "advances": 4
          },
          "Commerce": {
            "advances": 3
          },
          "Common Lore": {
            "specialities": {
              "All": {
                "advances": 1,
                "modifiers": [
                  {
                    "value": 10,
                    "source": "sheet Misc column"
                  }
                ]
              }
            }
          },
          "Deceive": {
            "advances": 1
          },
          "Dodge": {
            "advances": 1
          },
          "Forbidden Lore": {
            "specialities": {
              "Eldar": {
                "advances": 1
              },
              "Guild": {
                "advances": 1
              },
              "Inquisition": {
                "advances": 1,
                "modifiers": [
                  {
                    "value": 10,
                    "source": "sheet Misc column"
                  }
                ]
              }
            }
          },
          "Inquiry": {
            "advances": 1
          },
          "Interrogation": {
            "advances": 1
          },
          "Intimidate": {
            "advances": 1,
            "characteristic": "wp"
          },
          "Linguistics": {
            "specialities": {}
          },
          "Logic": {
            "advances": 0
          },
          "Medicae": {
            "advances": 3,
            "modifiers": [
              {
                "value": 40,
                "source": "sheet Misc column"
              }
            ]
          },
          "Navigate": {
            "specialities": {
              "Surface": {
                "advances": 1
              }
            }
          },
          "Operate": {
            "specialities": {}
          },
          "Parry": {
            "advances": 2,
            "modifiers": [
              {
                "value": 15,
                "source": "sheet Misc column"
              }
            ]
          },
          "Psyniscience": {
            "advances": 1
          },
          "Scholastic Lore": {
            "specialities": {
              "All": {
                "advances": 1,
                "modifiers": [
                  {
                    "value": 10,
                    "source": "sheet Misc column"
                  }
                ]
              },
              "Anatomy": {
                "advances": 3,
                "modifiers": [
                  {
                    "value": 10,
                    "source": "sheet Misc column"
                  }
                ]
              }
            }
          },
          "Scrutiny": {
            "advances": 1
          },
          "Security": {
            "advances": 0
          },
          "Sleight of Hand": {
            "advances": 0
          },
          "Stealth": {
            "advances": 0
          },
          "Survival": {
            "advances": 3
          },
          "Tech-Use": {
            "advances": 2,
            "modifiers": [
              {
                "value": 10,
                "source": "sheet Misc column"
              }
            ]
          },
          "Trade": {
            "specialities": {
              "Chymist": {
                "advances": 1
              }
            }
          }
        },
        "xp": {
          "total": 37e3,
          "ledger": [
            {
              "name": "EA: Warrant of trade",
              "cost": 750,
              "source": "Creation"
            },
            {
              "name": "Rank 1 Medicae",
              "cost": 100,
              "source": "Creation"
            },
            {
              "name": "Rank 1 Scrutiny",
              "cost": 100,
              "source": "Creation"
            },
            {
              "name": "Rank 1 Navigate Surface",
              "cost": 100,
              "source": "+1500 after prologue"
            },
            {
              "name": "Rank 2 Medicae",
              "cost": 200,
              "source": "+1500 after prologue"
            },
            {
              "name": "Rank 1 Charm",
              "cost": 100,
              "source": "+1500 after prologue"
            },
            {
              "name": "Rank 1 Commerce",
              "cost": 100,
              "source": "+1500 after prologue"
            },
            {
              "name": "Simple Fellowship",
              "cost": 100,
              "source": "+1500 after prologue"
            },
            {
              "name": "Intermediate Fellowship",
              "cost": 250,
              "source": "+1500 after prologue"
            },
            {
              "name": "Rank 2 Command",
              "cost": 200,
              "source": "+1500 after prologue"
            },
            {
              "name": "Simple Perception",
              "cost": 100,
              "source": "+1500 after prologue"
            },
            {
              "name": "Simple Intelligence",
              "cost": 100,
              "source": "+1500 after prologue"
            },
            {
              "name": "Simple Willpower",
              "cost": 250,
              "source": "+1500 after prologue"
            },
            {
              "name": "Rank 1 Decieve",
              "cost": 100,
              "source": "+1500 after prologue"
            },
            {
              "name": "Peer (Ostrakis Polity)",
              "cost": 200,
              "source": "+1500 after prologue"
            },
            {
              "name": "Rank 1 Inquiry",
              "cost": 100,
              "source": "+1500 after prologue"
            },
            {
              "name": "Rank 1 Parry",
              "cost": 300,
              "source": "+2500 after Daemon"
            },
            {
              "name": "Superior Chirugeon",
              "cost": 400,
              "source": "+2500 after Daemon"
            },
            {
              "name": "Renowned Warrant",
              "cost": 200,
              "source": "+2500 after Daemon"
            },
            {
              "name": "Legendary",
              "cost": 400,
              "source": "+2500 after Daemon"
            },
            {
              "name": "Infused Knowledge",
              "cost": 400,
              "source": "+2500 after Daemon"
            },
            {
              "name": "Jaded",
              "cost": 300,
              "source": "+2500 after Daemon"
            },
            {
              "name": "Rank 1 Tech-Use",
              "cost": 200,
              "source": "+2500 after Daemon"
            },
            {
              "name": "Intermediate Intelligence",
              "cost": 250,
              "source": "+2500 after Daemon"
            },
            {
              "name": "Trade: Chemist",
              "cost": 100,
              "source": "+2500 after Daemon"
            },
            {
              "name": "Weapon Training (Power)",
              "cost": 300,
              "source": "+1000 after Teleportarium Affair"
            },
            {
              "name": "Rank 2 Commerce",
              "cost": 200,
              "source": "+1000 after Teleportarium Affair"
            },
            {
              "name": "Rank 3 Commerce",
              "cost": 300,
              "source": "+1000 after Teleportarium Affair"
            },
            {
              "name": "Keen Intuition",
              "cost": 200,
              "source": "+1000 after Teleportarium Affair"
            },
            {
              "name": "Sprint",
              "cost": 600,
              "source": "+1500 after Garmr Mine Clearing"
            },
            {
              "name": "Rank 1 Dodge",
              "cost": 300,
              "source": "+1500 after Garmr Mine Clearing"
            },
            {
              "name": "Rank 2 Charm",
              "cost": 200,
              "source": "+1500 after Garmr Mine Clearing"
            },
            {
              "name": "Simple Weapon Skill",
              "cost": 500,
              "source": "+1500 after Garmr Mine Clearing"
            },
            {
              "name": "Forbidden Lore: Eldar",
              "cost": 100,
              "source": "+1500 after Eldar Tower, Station 128"
            },
            {
              "name": "Rank 1 Intimidation",
              "cost": 200,
              "source": "+1500 after Eldar Tower, Station 128"
            },
            {
              "name": "Resistance (Fear)",
              "cost": 600,
              "source": "+1500 after Eldar Tower, Station 128"
            },
            {
              "name": "Adamantium Faith",
              "cost": 600,
              "source": "+1500 after Eldar Tower, Station 128"
            },
            {
              "name": "Intermediate Weapon Skill",
              "cost": 750,
              "source": "+5000 After Junkrat Escape"
            },
            {
              "name": "Field Vivisection - Human",
              "cost": 450,
              "source": "+5000 After Junkrat Escape"
            },
            {
              "name": "Precision Killer (if above)",
              "cost": 900,
              "source": "+5000 After Junkrat Escape"
            },
            {
              "name": "Iron Resolve",
              "cost": 450,
              "source": "+5000 After Junkrat Escape"
            },
            {
              "name": "Iron Faith",
              "cost": 600,
              "source": "+5000 After Junkrat Escape"
            },
            {
              "name": "Inspiring Aura",
              "cost": 300,
              "source": "+5000 After Junkrat Escape"
            },
            {
              "name": "Bulwark of Faith",
              "cost": 450,
              "source": "+5000 After Junkrat Escape"
            },
            {
              "name": "Rank 1 Awareness",
              "cost": 100,
              "source": "+5000 After Junkrat Escape"
            },
            {
              "name": "Rank 2 Parry",
              "cost": 600,
              "source": "+5000 After Junkrat Escape"
            },
            {
              "name": "Rank 3 Command",
              "cost": 300,
              "source": "+5000 After Junkrat Escape"
            },
            {
              "name": "Rank 1 Scholastic Lore (Anatomy)",
              "cost": 100,
              "source": "+5000 After Junkrat Escape"
            },
            {
              "name": "Rank 2 Scholastic Lore (Anatomy)",
              "cost": 200,
              "source": "+5000 After Junkrat Escape"
            },
            {
              "name": "Rank 3 Scholastic Lore (Anatomy)",
              "cost": 300,
              "source": "+5000 After Junkrat Escape"
            },
            {
              "name": "Instrument of His Will",
              "cost": 600,
              "source": "+1800 After Mountain, Bulwark, Tarot Card"
            },
            {
              "name": "Personal Equipment",
              "cost": 600,
              "source": "+1800 After Mountain, Bulwark, Tarot Card"
            },
            {
              "name": "Rank 3 Medicae",
              "cost": 300,
              "source": "+1800 After Mountain, Bulwark, Tarot Card"
            },
            {
              "name": "Rank 2 Awareness",
              "cost": 200,
              "source": "+1800 After Mountain, Bulwark, Tarot Card"
            },
            {
              "name": "Deny the Witch",
              "cost": 450,
              "source": "+3000 After Pokemon"
            },
            {
              "name": "Sprint",
              "cost": 600,
              "source": "600"
            },
            {
              "name": "Purity of Hatred",
              "cost": 450,
              "source": "450"
            },
            {
              "name": "Witch Hunter",
              "cost": 300,
              "source": "300"
            },
            {
              "name": "Unfaultering Redemption",
              "cost": 450,
              "source": "450"
            },
            {
              "name": "Firebrand's Call",
              "cost": 600,
              "source": "600"
            },
            {
              "name": "Mind Sight",
              "cost": 200,
              "source": "200"
            },
            {
              "name": "Mind Trap",
              "cost": 300,
              "source": "300"
            },
            {
              "name": "Cleanse and Purify",
              "cost": 600,
              "source": "600"
            },
            {
              "name": "Weapon Training (Flamer)",
              "cost": 300,
              "source": "300"
            },
            {
              "name": "Inescapable Attack",
              "cost": 900,
              "source": "900"
            },
            {
              "name": "House Honors",
              "cost": 200,
              "source": "200"
            },
            {
              "name": "House Marksman\u2019s Honors",
              "cost": 450,
              "source": "450"
            },
            {
              "name": "Simple Agility",
              "cost": 500,
              "source": "+X While Abroad"
            },
            {
              "name": "Step Aside",
              "cost": 1200,
              "source": "+X While Abroad"
            },
            {
              "name": "Trained Weapon Skill",
              "cost": 750,
              "source": "+X While Abroad"
            },
            {
              "name": "Rank 3 Charm",
              "cost": 300,
              "source": "+X While Abroad"
            },
            {
              "name": "Rank 1 Survival",
              "cost": 100,
              "source": "+X While Abroad"
            },
            {
              "name": "Rank 2 Survival",
              "cost": 200,
              "source": "+X While Abroad"
            },
            {
              "name": "Improved Initiative",
              "cost": 300,
              "source": "+X While Abroad"
            },
            {
              "name": "Trained Fellowship",
              "cost": 500,
              "source": "+X While Abroad"
            },
            {
              "name": "Proficient Fellowship",
              "cost": 750,
              "source": "+X While Abroad"
            },
            {
              "name": "Intermediate Perception",
              "cost": 250,
              "source": "+X While Abroad"
            },
            {
              "name": "Rank 4 Command",
              "cost": 400,
              "source": "+X While Abroad"
            },
            {
              "name": "Rank 2 Tech Use",
              "cost": 200,
              "source": "+X While Abroad"
            },
            {
              "name": "Rank 1 Interrogation",
              "cost": 100,
              "source": "+X While Abroad"
            },
            {
              "name": "Rank 1 Forbidden Lore: Guild",
              "cost": 100,
              "source": "+X While Abroad"
            },
            {
              "name": "Master and Commander",
              "cost": 400,
              "source": "+X While Abroad"
            },
            {
              "name": "Rank 1 Acrobatics",
              "cost": 200,
              "source": "+X While Abroad"
            },
            {
              "name": "Rank 1 Athletics",
              "cost": 200,
              "source": "+X While Abroad"
            },
            {
              "name": "Resistance (Psychic)",
              "cost": 600,
              "source": "+600 post Ork planet"
            },
            {
              "name": "Intermediate Agility",
              "cost": 750,
              "source": "+600 post Ork planet"
            },
            {
              "name": "Bodyguard",
              "cost": 600,
              "source": "+600 post Ork planet"
            },
            {
              "name": "Swift Attack",
              "cost": 600,
              "source": "+600 post Ork planet"
            },
            {
              "name": "Rank 1 Forbidden Lore: Inquisition",
              "cost": 100,
              "source": "+600 post Ork planet"
            },
            {
              "name": "Rank 3 Survival",
              "cost": 300,
              "source": "+600 post Ork planet"
            },
            {
              "name": "Lightning Attack",
              "cost": 1200,
              "source": "1200"
            },
            {
              "name": "One-on-One",
              "cost": 900,
              "source": "900"
            },
            {
              "name": "FL (Hereticus)",
              "cost": 100,
              "source": "100"
            },
            {
              "name": "FL (Egarian Artifice)",
              "cost": 100,
              "source": "100"
            },
            {
              "name": "FL (Astartes)",
              "cost": 100,
              "source": "100"
            },
            {
              "name": "FL (Malleus)",
              "cost": 100,
              "source": "100"
            },
            {
              "name": "FL (Daemonology)",
              "cost": 100,
              "source": "100"
            },
            {
              "name": "FL (Yu'vath)",
              "cost": 100,
              "source": "100"
            },
            {
              "name": "FL (Skaaldir Clans)",
              "cost": 100,
              "source": "100"
            },
            {
              "name": "Mounted Warrior",
              "cost": 600,
              "source": "600"
            },
            {
              "name": "Intermediate Willpower",
              "cost": 500,
              "source": "500"
            },
            {
              "name": "Counter Attack",
              "cost": 900,
              "source": "900"
            },
            {
              "name": "The Grey Hand (Rex)",
              "cost": 300,
              "source": "300"
            }
          ],
          "spent": 37e3
        },
        "aptitudes": [
          "Fellowship",
          "Intelligence",
          "Perception",
          "Willpower",
          "Fieldcraft",
          "Social",
          "Knowledge",
          "Leadership"
        ],
        "tarot": {},
        "psy": {
          "rating": 0,
          "class": "none",
          "sustained": 0
        },
        "psychicPowers": [],
        "insanity": {
          "points": 0,
          "disorders": []
        },
        "corruption": {
          "points": 1,
          "malignancies": [],
          "mutations": []
        },
        "criticalInjuries": [],
        "amputations": [],
        "talents": [
          "Contact Network",
          "Light Sleeper",
          "Peer (Cartels, Ostrakis)",
          "Clues from the Crowd",
          "Warrant of Trade",
          "Ambassador Imperialis",
          "Halo of Command",
          "Renowned Warrant",
          "Superior Chirugeon",
          "Jaded",
          "Legendary",
          "Infused Knowledge",
          "Keen Intuition",
          "Resistance (Fear, Psychic)",
          "Adamantium Faith",
          "Iron Resolve",
          "Iron Faith",
          "Inspiring Aura",
          "Bulwark of Faith",
          "Field Vivisection (Human)",
          "Precision Killer",
          "Instrument of His Will",
          "Personal Equipment",
          "Deny the Witch",
          "Witch Hunter",
          "Unfaultering Redemption",
          "Firebrand's Call",
          "Purity of Hatred",
          "Hatred (Psykers)",
          "House Honors",
          "House Marksman\u2019s Honors",
          "The Grey Hand",
          "Step Aside",
          "Mind Sight",
          "Mind Trap",
          "Cleanse and Purify",
          "Bodyguard",
          "Improved Initiative",
          "Inescapable Attack",
          "Swift Attack",
          "Sprint",
          "Mounted Warrior",
          "Counter Attack",
          "One-on-One",
          "Lightning Attack",
          "Master and Commander"
        ],
        "traits": [],
        "conditions": [],
        "circumstances": [],
        "weapons": [
          {
            "name": "Aether Blade",
            "class": "melee",
            "damage": "1d5+2",
            "pen": 0,
            "damageType": "Energy",
            "qualities": [
              "See note"
            ],
            "craftsmanship": "Good",
            "rof": {
              "single": true,
              "burst": 0,
              "full": 0
            },
            "sbMultiplier": 1
          },
          {
            "name": "Edge of Night",
            "class": "melee",
            "damage": "1d10+3",
            "pen": 1,
            "damageType": "Rending",
            "qualities": [
              "Balanced",
              "Proven(4)",
              "RazorSharp"
            ],
            "craftsmanship": "Best",
            "rof": {
              "single": true,
              "burst": 0,
              "full": 0
            },
            "sbMultiplier": 1
          },
          {
            "name": "Shield of Commander Yalder",
            "class": "melee",
            "damage": "1d10",
            "pen": 0,
            "damageType": "Impact",
            "qualities": [
              "Defensive"
            ],
            "craftsmanship": "Common",
            "rof": {
              "single": true,
              "burst": 0,
              "full": 0
            },
            "sbMultiplier": 1
          },
          {
            "name": "Hand Cannon",
            "class": "basic",
            "damage": "1d10+4",
            "pen": 2,
            "damageType": "Impact",
            "qualities": [
              "Reliable",
              "Reload Full"
            ],
            "craftsmanship": "Common",
            "rof": {
              "single": true,
              "burst": 0,
              "full": 0
            },
            "clip": {
              "max": 5,
              "value": 5
            }
          },
          {
            "name": "[STORED FOR XENOS] Our Leader's Ire",
            "class": "basic",
            "damage": "1d10+4",
            "pen": 2,
            "damageType": "Energy",
            "qualities": [
              "Flame",
              "Spray",
              "Recharge"
            ],
            "craftsmanship": "Common",
            "rof": {
              "single": true,
              "burst": 0,
              "full": 0
            },
            "clip": {
              "max": 6,
              "value": 6
            }
          },
          {
            "name": "Exterminator Pistol (2x)",
            "class": "basic",
            "damage": "1d10+5",
            "pen": 1,
            "damageType": "Energy",
            "qualities": [
              "Flame",
              "Spray",
              "Felling (2)"
            ],
            "craftsmanship": "Common",
            "rof": {
              "single": true,
              "burst": 0,
              "full": 0
            },
            "clip": {
              "max": 2,
              "value": 2
            }
          },
          {
            "name": "[STORED FOR XENOS] Voidblade",
            "class": "melee",
            "damage": "1d10",
            "pen": 10,
            "damageType": "Rending",
            "qualities": [
              "Corrosive",
              "Felling(10)",
              "Razor Sharp",
              "Tearing"
            ],
            "craftsmanship": "Best",
            "rof": {
              "single": true,
              "burst": 0,
              "full": 0
            },
            "sbMultiplier": 1
          },
          {
            "name": "Hand of Retribution",
            "class": "melee",
            "damage": "1d10+5",
            "pen": 6,
            "damageType": "Energy",
            "qualities": [
              "Power Field"
            ],
            "craftsmanship": "Best",
            "rof": {
              "single": true,
              "burst": 0,
              "full": 0
            },
            "sbMultiplier": 1
          }
        ],
        "armourItems": [],
        "gear": [
          {
            "name": "Microbead",
            "equipped": true,
            "weight": 0
          },
          {
            "name": "Fine Clothes",
            "equipped": true,
            "weight": 0
          },
          {
            "name": "Ancestral Seal (Heirloom)",
            "equipped": true,
            "weight": 2
          },
          {
            "name": "Suppression Shield",
            "equipped": true,
            "weight": 5
          },
          {
            "name": "Tempestuous Armor",
            "equipped": true,
            "weight": 15
          },
          {
            "name": "Advanced Medikit",
            "equipped": true,
            "weight": 5
          },
          {
            "name": "Aether Blade",
            "equipped": true,
            "weight": 3
          },
          {
            "name": "Smoke Grenades",
            "equipped": true,
            "weight": 0.5
          },
          {
            "name": "Bleeder Rounds (2 Clips)",
            "equipped": true
          },
          {
            "name": "Hand of Retribution",
            "equipped": true
          },
          {
            "name": "Cyber-Implant Tools",
            "equipped": true
          },
          {
            "name": "Hand Cannon",
            "equipped": true
          },
          {
            "name": "Brazier of St Roberto",
            "equipped": true
          },
          {
            "name": "Cameleoline Cloak",
            "equipped": true,
            "weight": 0
          },
          {
            "name": "Exterminator Pistol (2x)",
            "equipped": true,
            "weight": 2
          },
          {
            "name": "Rebreather",
            "equipped": true,
            "weight": 0
          },
          {
            "name": "Deadspace Earpieces",
            "equipped": true
          },
          {
            "name": "Filtration Plugs",
            "equipped": true
          },
          {
            "name": "Krys the Charron Servitor",
            "equipped": true
          },
          {
            "name": "Bell the Servitor Drone",
            "equipped": true
          },
          {
            "name": "Astor the Augur Skull",
            "equipped": true
          },
          {
            "name": "Comm Leech",
            "equipped": true
          },
          {
            "name": "Alpha Legionare Bolter",
            "equipped": true
          },
          {
            "name": "Voidblade",
            "equipped": true,
            "weight": 1
          },
          {
            "name": "Clip Drop Harness",
            "equipped": true
          },
          {
            "name": "Wraithbone Chunk",
            "equipped": true
          },
          {
            "name": "Iridescent Metal",
            "equipped": true
          }
        ],
        "field": {
          "rating": 30,
          "overloadMax": 0
        },
        "source": {
          "adapter": "xlsx-campaign-v3",
          "file": "Harys Abaoth.xlsx",
          "importedAt": "2026-07-12T00:48:02.856Z",
          "unmapped": [
            "armour worn as items (the STATS AP scalar is the flat armour block)",
            "house content (Dramatic Moments, custom traits)",
            "weapon trainings"
          ]
        }
      }
    },
    {
      "id": "ogg",
      "name": "Ogg",
      "doc": {
        "schemaVersion": 3,
        "kind": "dh2.character",
        "system": "dh2",
        "name": "Ogg",
        "characteristics": {
          "ws": {
            "base": 62,
            "advances": 0,
            "modifiers": []
          },
          "bs": {
            "base": 38,
            "advances": 0,
            "modifiers": []
          },
          "s": {
            "base": 40,
            "advances": 2,
            "modifiers": []
          },
          "t": {
            "base": 60,
            "advances": 0,
            "modifiers": []
          },
          "ag": {
            "base": 25,
            "advances": 4,
            "modifiers": []
          },
          "int": {
            "base": 21,
            "advances": 0,
            "modifiers": []
          },
          "per": {
            "base": 38,
            "advances": 0,
            "modifiers": []
          },
          "wp": {
            "base": 50,
            "advances": 0,
            "modifiers": []
          },
          "fel": {
            "base": 17,
            "advances": 3,
            "modifiers": []
          }
        },
        "unnatural": {
          "s": 2,
          "t": 2
        },
        "armour": {
          "head": 0,
          "body": 0,
          "leftArm": 0,
          "rightArm": 0,
          "leftLeg": 0,
          "rightLeg": 0
        },
        "wounds": {
          "critical": 0,
          "current": 19,
          "max": 19
        },
        "fate": {
          "current": 1,
          "max": 1
        },
        "fatigue": {
          "current": 0
        },
        "skills": {
          "Acrobatics": {
            "advances": 0
          },
          "Athletics": {
            "advances": 3
          },
          "Awareness": {
            "advances": 1
          },
          "Charm": {
            "advances": 0
          },
          "Command": {
            "advances": 0
          },
          "Commerce": {
            "advances": 0
          },
          "Common Lore": {
            "specialities": {
              "Tau": {
                "advances": 1
              }
            }
          },
          "Deceive": {
            "advances": 0
          },
          "Dodge": {
            "advances": 4
          },
          "Forbidden Lore": {
            "specialities": {
              "Warp": {
                "advances": 1
              }
            }
          },
          "Inquiry": {
            "advances": 0
          },
          "Interrogation": {
            "advances": 0
          },
          "Intimidate": {
            "advances": 1
          },
          "Linguistics": {
            "specialities": {
              "Tau": {
                "advances": 1
              }
            }
          },
          "Logic": {
            "advances": 0
          },
          "Medicae": {
            "advances": 0
          },
          "Navigate": {
            "specialities": {}
          },
          "Operate": {
            "specialities": {}
          },
          "Parry": {
            "advances": 4
          },
          "Psyniscience": {
            "advances": 0
          },
          "Scholastic Lore": {
            "specialities": {}
          }
        },
        "xp": {
          "total": 18500,
          "ledger": [],
          "spent": 18350
        },
        "aptitudes": [
          {
            "name": "Tech",
            "source": "Background"
          },
          {
            "name": "Toughness",
            "source": "Homeworld"
          },
          {
            "name": "BS",
            "source": "Role"
          },
          {
            "name": "Defense",
            "source": "Role"
          },
          {
            "name": "Offense",
            "source": "Role"
          },
          {
            "name": "Strength",
            "source": "Role"
          },
          {
            "name": "WS",
            "source": "Role"
          }
        ],
        "tarot": {},
        "psy": {
          "rating": 0,
          "class": "none",
          "sustained": 0
        },
        "psychicPowers": [],
        "insanity": {
          "points": 6,
          "disorders": []
        },
        "corruption": {
          "points": 7,
          "malignancies": [],
          "mutations": []
        },
        "criticalInjuries": [],
        "amputations": [],
        "talents": [
          "Iron Jaw",
          "Weapon Training (Power)",
          "Step Aside",
          "Bodyguard",
          "Combat master",
          "Crushing Blow",
          "Swift Attack",
          "Counter Attack",
          "One-on-one",
          "Hardy",
          "True Grit",
          "Lightning Attack",
          "Weapon Training (SP)",
          "Weapon Training (Low Tech)",
          "Weapon Training (Tau Fire Caste)",
          "Whirlwind of Death",
          "Inescapable Attck (WS)",
          "Leaping Dodge",
          "Ambidextrous",
          "Hatred (Genestealers)",
          "Hard Target",
          "Two Weapon Wielder",
          "Two Weapon Master",
          "Sound Constitution x 6",
          "He was good to me",
          "Dis A Job for a Tougher Me",
          "Shield Wall"
        ],
        "traits": [],
        "conditions": [],
        "circumstances": [],
        "weapons": [
          {
            "name": "(unnamed weapon)",
            "class": "melee",
            "damage": "1d10+4",
            "pen": 6,
            "damageType": "Energy",
            "qualities": [
              "balanced",
              "power",
              "+30 to conceal"
            ],
            "craftsmanship": "Best",
            "rof": {
              "single": true,
              "burst": 0,
              "full": 0
            },
            "sbMultiplier": 1
          },
          {
            "name": "The Greaterest Good",
            "class": "melee",
            "damage": "2d10+5",
            "pen": 0,
            "damageType": "Energy",
            "qualities": [
              "defensive",
              "6 ap to body and arm"
            ],
            "craftsmanship": "Best",
            "rof": {
              "single": true,
              "burst": 0,
              "full": 0
            },
            "sbMultiplier": 1
          }
        ],
        "armourItems": [],
        "gear": [
          {
            "name": "Power Shield",
            "equipped": true
          },
          {
            "name": "(B) Flail of Chastisement, Mono, Custom Grip",
            "equipped": true
          },
          {
            "name": "(G) Legionary Armor",
            "equipped": true
          },
          {
            "name": "Tau Pulse Pistol",
            "equipped": true
          },
          {
            "name": "Karelian Repulsor",
            "equipped": true
          },
          {
            "name": "Anuvver Wun",
            "equipped": true
          },
          {
            "name": "Git Vision Goggles",
            "equipped": true
          }
        ],
        "field": {
          "rating": 0,
          "overloadMax": 0
        },
        "source": {
          "adapter": "xlsx-campaign-v3",
          "file": "Ogg.xlsx",
          "importedAt": "2026-07-12T00:48:03.017Z",
          "unmapped": [
            "armour is the STATS scalar applied to all locations",
            "armour worn as items (the STATS AP scalar is the flat armour block)",
            "house content (Dramatic Moments, custom traits)",
            "weapon trainings"
          ]
        }
      }
    },
    {
      "id": "rex-hellerand",
      "name": "Rex Hellerand",
      "doc": {
        "schemaVersion": 3,
        "kind": "dh2.character",
        "system": "dh2",
        "name": "Rex Hellerand",
        "characteristics": {
          "ws": {
            "base": 41,
            "advances": 0,
            "modifiers": []
          },
          "bs": {
            "base": 43,
            "advances": 4,
            "modifiers": []
          },
          "s": {
            "base": 24,
            "advances": 2,
            "modifiers": []
          },
          "t": {
            "base": 31,
            "advances": 2,
            "modifiers": []
          },
          "ag": {
            "base": 56,
            "advances": 0,
            "modifiers": []
          },
          "int": {
            "base": 49,
            "advances": 1,
            "modifiers": []
          },
          "per": {
            "base": 40,
            "advances": 1,
            "modifiers": []
          },
          "wp": {
            "base": 44,
            "advances": 0,
            "modifiers": []
          },
          "fel": {
            "base": 48,
            "advances": 1,
            "modifiers": []
          }
        },
        "unnatural": {},
        "armour": {
          "head": 6,
          "body": 6,
          "leftArm": 6,
          "rightArm": 6,
          "leftLeg": 6,
          "rightLeg": 6
        },
        "wounds": {
          "critical": 0,
          "current": 11,
          "max": 11
        },
        "fate": {
          "current": 4,
          "max": 4
        },
        "fatigue": {
          "current": 0
        },
        "skills": {
          "Acrobatics": {
            "advances": 2
          },
          "Athletics": {
            "advances": 2
          },
          "Awareness": {
            "advances": 2
          },
          "Charm": {
            "advances": 3
          },
          "Command": {
            "advances": 3
          },
          "Commerce": {
            "advances": 1
          },
          "Common Lore": {
            "specialities": {
              "Underworld": {
                "advances": 2
              },
              "Reach": {
                "advances": 2
              }
            }
          },
          "Deceive": {
            "advances": 2
          },
          "Dodge": {
            "advances": 4
          },
          "Forbidden Lore": {
            "specialities": {
              "Daemonology": {
                "advances": 1
              },
              "Criminal Cartels and Smugglers": {
                "advances": 1
              },
              "Ordo Malleus": {
                "advances": 1
              }
            }
          },
          "Inquiry": {
            "advances": 2
          },
          "Interrogation": {
            "advances": 2
          },
          "Intimidate": {
            "advances": 1
          },
          "Linguistics": {
            "specialities": {
              "Low Gothic": {
                "advances": 0
              },
              "High Gothic": {
                "advances": 1
              },
              "Underworld": {
                "advances": 1
              }
            }
          },
          "Logic": {
            "advances": 0
          },
          "Medicae": {
            "advances": 2
          },
          "Navigate": {
            "specialities": {
              "Surface": {
                "advances": 1
              },
              "Stellar": {
                "advances": 1
              },
              "Warp": {
                "advances": 1
              }
            }
          },
          "Operate": {
            "specialities": {
              "Aeronautica": {
                "advances": 3
              },
              "Surface": {
                "advances": 1
              },
              "Voidship": {
                "advances": 1
              }
            }
          },
          "Parry": {
            "advances": 0
          },
          "Psyniscience": {
            "advances": 0
          },
          "Scholastic Lore": {
            "specialities": {
              "Myths of the Reach": {
                "advances": 1
              },
              "Cryptography": {
                "advances": 1
              }
            }
          },
          "Scrutiny": {
            "advances": 2
          },
          "Security": {
            "advances": 2
          },
          "Sleight of Hand": {
            "advances": 1
          },
          "Stealth": {
            "advances": 2
          },
          "Survival": {
            "advances": 0
          },
          "Tech-Use": {
            "advances": 2
          }
        },
        "xp": {
          "total": 37e3,
          "ledger": [
            {
              "name": "S1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "S1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "S1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "S1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "S1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "S1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "C1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "C2",
              "cost": 2,
              "source": "Creation"
            },
            {
              "name": "S2",
              "cost": 2,
              "source": "Creation"
            },
            {
              "name": "S2",
              "cost": 2,
              "source": "Creation"
            },
            {
              "name": "S2",
              "cost": 2,
              "source": "Creation"
            },
            {
              "name": "C1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "S1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "T2",
              "cost": 2,
              "source": "Creation"
            },
            {
              "name": "S2",
              "cost": 2,
              "source": "Creation"
            },
            {
              "name": "C3",
              "cost": 3,
              "source": "Creation"
            },
            {
              "name": "S2",
              "cost": 2,
              "source": "Creation"
            },
            {
              "name": "S1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "S2",
              "cost": 2,
              "source": "Creation"
            },
            {
              "name": "S2",
              "cost": 2,
              "source": "Creation"
            },
            {
              "name": "S3",
              "cost": 3,
              "source": "Creation"
            },
            {
              "name": "C4",
              "cost": 4,
              "source": "Creation"
            },
            {
              "name": "C1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "S2",
              "cost": 2,
              "source": "Creation"
            },
            {
              "name": "C1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "C2",
              "cost": 2,
              "source": "Creation"
            },
            {
              "name": "C3",
              "cost": 3,
              "source": "Creation"
            },
            {
              "name": "S1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "S2",
              "cost": 2,
              "source": "Creation"
            },
            {
              "name": "S3",
              "cost": 3,
              "source": "Creation"
            },
            {
              "name": "T1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "S1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "S4",
              "cost": 4,
              "source": "Creation"
            },
            {
              "name": "S2",
              "cost": 2,
              "source": "Creation"
            },
            {
              "name": "S1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "S1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "S2",
              "cost": 2,
              "source": "Creation"
            },
            {
              "name": "T1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "C2",
              "cost": 2,
              "source": "Creation"
            },
            {
              "name": "T1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "C1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "C2",
              "cost": 2,
              "source": "Creation"
            },
            {
              "name": "C2",
              "cost": 2,
              "source": "Creation"
            },
            {
              "name": "C1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "S1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "S2",
              "cost": 2,
              "source": "Creation"
            },
            {
              "name": "S2-3",
              "cost": 2,
              "source": "Creation"
            },
            {
              "name": "T2",
              "cost": 5545,
              "source": "Creation"
            },
            {
              "name": "S3",
              "cost": 3,
              "source": "Creation"
            },
            {
              "name": "S3",
              "cost": 3,
              "source": "Creation"
            },
            {
              "name": "C1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "C4",
              "cost": 4,
              "source": "Creation"
            },
            {
              "name": "C5",
              "cost": 5,
              "source": "Pox"
            },
            {
              "name": "S3",
              "cost": 3,
              "source": "Trial of Sands"
            },
            {
              "name": "C4",
              "cost": 4,
              "source": "Trial of Sands"
            },
            {
              "name": "C3",
              "cost": 3,
              "source": "Trial of Sands"
            },
            {
              "name": "C3",
              "cost": 3,
              "source": "Trial of Sands"
            },
            {
              "name": "C2",
              "cost": 2,
              "source": "Trial of Sands"
            },
            {
              "name": "T1",
              "cost": 1,
              "source": "Trial of Sands"
            },
            {
              "name": "T1",
              "cost": 1,
              "source": "Trial of Sands"
            },
            {
              "name": "S3",
              "cost": 3,
              "source": "Trial of Sands"
            },
            {
              "name": "C5",
              "cost": 5,
              "source": "Trial of Sands"
            },
            {
              "name": "T4",
              "cost": 4,
              "source": "Trial of Sands"
            },
            {
              "name": "S3",
              "cost": 3,
              "source": "Trial of Sands"
            },
            {
              "name": "C3",
              "cost": 3,
              "source": "Trial of Sands"
            },
            {
              "name": "C2",
              "cost": 2,
              "source": "Trial of Sands"
            },
            {
              "name": "S3",
              "cost": 3,
              "source": "Trial of Sands"
            },
            {
              "name": "S4",
              "cost": 4,
              "source": "Trial of Sands"
            },
            {
              "name": "S2",
              "cost": 2,
              "source": "Trial of Sands"
            },
            {
              "name": "S2",
              "cost": 2,
              "source": "Trial of Sands"
            }
          ],
          "spent": 36600
        },
        "aptitudes": [
          {
            "name": "Intelligence",
            "source": "Homeworld"
          },
          {
            "name": "Agility",
            "source": "Role"
          },
          {
            "name": "Ballistic Skill",
            "source": "Role"
          },
          {
            "name": "Defense",
            "source": "Role"
          },
          {
            "name": "Fellowship",
            "source": "Role"
          },
          {
            "name": "Finesse",
            "source": "Role"
          },
          {
            "name": "Social",
            "source": "Background"
          }
        ],
        "tarot": {},
        "psy": {
          "rating": 0,
          "class": "none",
          "sustained": 0
        },
        "psychicPowers": [],
        "insanity": {
          "points": 28,
          "disorders": []
        },
        "corruption": {
          "points": 13,
          "malignancies": [],
          "mutations": []
        },
        "criticalInjuries": [],
        "amputations": [],
        "talents": [
          "Strong Minded",
          "Weapon Training (Las)",
          "Weapon Training (Chain)",
          "Catfall",
          "Ambidextrous",
          "Quick Draw",
          "Keen Intuition",
          "Mastery of Gunnery",
          "Marksman",
          "Double Tap",
          "Clues from the Crowd",
          "Inescapable Attack",
          "Hard Target",
          "Two-Weapon Wielder (Ranged)",
          "Weapon Training (SP)",
          "Mighty Shot",
          "Step Aside",
          "Two-Weapon Master",
          "Weapon Training (Driver)",
          "Rapid Reload",
          "Deathdealer",
          "Independent Targeting",
          "Coordinated Interrogation",
          "Precision Killer",
          "Mounted Warrior (Ranged) x1",
          "Leaping Dodge",
          "Sprint",
          "Jaded",
          "Target Selection",
          "Weapon-Tech",
          "Close-Quarters Expertise",
          "Inspiring Aura",
          "Exotic WT (Shuriken)",
          "Resistance (Fear)",
          "Resistance (Psy Power)",
          "Weapon Training (Melta)",
          "Fleet and Fated",
          "Evasive Action",
          "The Iron Warren"
        ],
        "traits": [],
        "conditions": [],
        "circumstances": [],
        "weapons": [
          {
            "name": "Driver SMG",
            "class": "basic",
            "damage": "1d10",
            "pen": 0,
            "damageType": "Impact",
            "qualities": [
              "Storm",
              "Driver Grip",
              "Extended Mag"
            ],
            "craftsmanship": "Common",
            "rof": {
              "single": false,
              "burst": 0,
              "full": 10
            },
            "clip": {
              "max": 40,
              "value": 40
            }
          },
          {
            "name": "Shuriken Pistol",
            "class": "basic",
            "damage": "1d10+4",
            "pen": 3,
            "damageType": "Rending",
            "qualities": [
              "Razor Sharp",
              "Reliable"
            ],
            "craftsmanship": "Common",
            "rof": {
              "single": true,
              "burst": 3,
              "full": 0
            },
            "clip": {
              "max": 60,
              "value": 60
            }
          },
          {
            "name": "Cerberus",
            "class": "basic",
            "damage": "1d10+4",
            "pen": 2,
            "damageType": "Impact",
            "qualities": [],
            "craftsmanship": "Common",
            "rof": {
              "single": true,
              "burst": 0,
              "full": 0
            },
            "clip": {
              "max": 6,
              "value": 6
            }
          }
        ],
        "armourItems": [],
        "gear": [
          {
            "name": "Sturm and Drang (Quarters)",
            "equipped": true
          },
          {
            "name": "Chamoleoline Cloak",
            "equipped": true
          },
          {
            "name": "Injector",
            "equipped": true
          },
          {
            "name": "Slaught x2",
            "equipped": true
          },
          {
            "name": "Multikey",
            "equipped": true
          },
          {
            "name": "Militarum Tempestus Carapace (good)",
            "equipped": true
          },
          {
            "name": "Microbead",
            "equipped": true
          },
          {
            "name": "Auspex",
            "equipped": true
          },
          {
            "name": "Archaeotech Preysense Goggles",
            "equipped": true
          },
          {
            "name": "Medi-kit",
            "equipped": true
          },
          {
            "name": "Lho Sticks",
            "equipped": true
          },
          {
            "name": "Stimm",
            "equipped": true
          },
          {
            "name": "Re-Caf",
            "equipped": true
          },
          {
            "name": "Chivalry",
            "equipped": true
          },
          {
            "name": "Enclaver Holo-Guard Armor (Implant)",
            "equipped": true
          },
          {
            "name": "Eldar flute I can't play (Quarters)",
            "equipped": true
          },
          {
            "name": "2x Custom Hot-Shot Las-Pistols (Quarters)",
            "equipped": true
          },
          {
            "name": "Austros' Liquor (quarters)",
            "equipped": true
          },
          {
            "name": "Bionic Leg (left)",
            "equipped": true
          },
          {
            "name": "Driver SMG",
            "equipped": true
          },
          {
            "name": "Shuriken Pistol",
            "equipped": true
          },
          {
            "name": "Cerberus",
            "equipped": true
          },
          {
            "name": "Bulldog",
            "equipped": true
          },
          {
            "name": "Adherence Grenades",
            "equipped": true
          },
          {
            "name": "Modified Inferno Pistol",
            "equipped": true
          }
        ],
        "field": {
          "rating": 0,
          "overloadMax": 0
        },
        "source": {
          "adapter": "xlsx-campaign-v3",
          "file": "Rex Hellerand - Sheet.xlsx",
          "importedAt": "2026-07-12T00:48:03.639Z",
          "unmapped": [
            "armour is the STATS scalar applied to all locations",
            "armour worn as items (the STATS AP scalar is the flat armour block)",
            "house content (Dramatic Moments, custom traits)",
            "weapon trainings"
          ]
        }
      }
    },
    {
      "id": "sgt-reco-tamarin-of-the-401st-trailblaizer-unit",
      "name": "Sgt. Reco Tamarin of the 401st Trailblaizer Unit",
      "doc": {
        "schemaVersion": 3,
        "kind": "dh2.character",
        "system": "dh2",
        "name": "Sgt. Reco Tamarin of the 401st Trailblaizer Unit",
        "characteristics": {
          "ws": {
            "base": 34,
            "advances": 0,
            "modifiers": []
          },
          "bs": {
            "base": 39,
            "advances": 4,
            "modifiers": []
          },
          "s": {
            "base": 30,
            "advances": 0,
            "modifiers": []
          },
          "t": {
            "base": 36,
            "advances": 0,
            "modifiers": []
          },
          "ag": {
            "base": 44,
            "advances": 0,
            "modifiers": []
          },
          "int": {
            "base": 38,
            "advances": 0,
            "modifiers": []
          },
          "per": {
            "base": 43,
            "advances": 4,
            "modifiers": []
          },
          "wp": {
            "base": 33,
            "advances": 0,
            "modifiers": []
          },
          "fel": {
            "base": 35,
            "advances": 0,
            "modifiers": []
          }
        },
        "unnatural": {},
        "armour": {
          "head": 0,
          "body": 0,
          "leftArm": 0,
          "rightArm": 0,
          "leftLeg": 0,
          "rightLeg": 0
        },
        "wounds": {
          "critical": 0,
          "current": 0,
          "max": 13
        },
        "fate": {
          "current": 3,
          "max": 3
        },
        "fatigue": {
          "current": 0
        },
        "skills": {
          "Acrobatics": {
            "advances": 2
          },
          "Athletics": {
            "advances": 1
          },
          "Awareness": {
            "advances": 3
          },
          "Charm": {
            "advances": 0
          },
          "Command": {
            "advances": 0
          },
          "Commerce": {
            "advances": 0
          },
          "Common Lore": {
            "specialities": {
              "Imperial Guard": {
                "advances": 1
              }
            }
          },
          "Deceive": {
            "advances": 0
          },
          "Dodge": {
            "advances": 3
          },
          "Forbidden Lore": {
            "specialities": {
              "Xenos": {
                "advances": 0
              }
            }
          },
          "Inquiry": {
            "advances": 0
          },
          "Interrogation": {
            "advances": 0
          },
          "Intimidate": {
            "advances": 0
          },
          "Linguistics": {
            "specialities": {}
          },
          "Logic": {
            "advances": 0
          },
          "Medicae": {
            "advances": 0
          },
          "Navigate": {
            "specialities": {
              "Surface": {
                "advances": 4
              }
            }
          },
          "Operate": {
            "specialities": {
              "Surface": {
                "advances": 4
              }
            }
          },
          "Parry": {
            "advances": 0
          },
          "Psyniscience": {
            "advances": 0
          },
          "Scholastic Lore": {
            "specialities": {
              "All": {
                "advances": 0
              }
            }
          },
          "Scrutiny": {
            "advances": 0
          },
          "Security": {
            "advances": 0
          },
          "Sleight of Hand": {
            "advances": 0
          },
          "Stealth": {
            "advances": 4,
            "modifiers": [
              {
                "value": 10,
                "source": "sheet Misc column"
              }
            ]
          },
          "Survival": {
            "advances": 2
          },
          "Tech-Use": {
            "advances": 4
          }
        },
        "xp": {
          "total": 17e3,
          "ledger": [],
          "spent": 16850
        },
        "aptitudes": [
          {
            "name": "Agility",
            "source": "HW"
          },
          {
            "name": "Fieldcraft",
            "source": "BG"
          },
          {
            "name": "Fellowship",
            "source": "Role"
          },
          {
            "name": "Intelligence",
            "source": "Role"
          },
          {
            "name": "Perception",
            "source": "Role"
          },
          {
            "name": "Social",
            "source": "Role"
          },
          {
            "name": "Tech",
            "source": "Role"
          }
        ],
        "tarot": {},
        "psy": {
          "rating": 0,
          "class": "none",
          "sustained": 0
        },
        "psychicPowers": [],
        "insanity": {
          "points": 0,
          "disorders": []
        },
        "corruption": {
          "points": 0,
          "malignancies": [],
          "mutations": []
        },
        "criticalInjuries": [],
        "amputations": [],
        "talents": [
          "Keen Intuition",
          "Inescapable Attack",
          "Target Selection",
          "Preternatural Precision",
          "Hatred Orcs",
          "Mighty Shot",
          "Quick Draw"
        ],
        "traits": [],
        "conditions": [],
        "circumstances": [],
        "weapons": [
          {
            "name": "Long-Las",
            "class": "basic",
            "damage": "1d10+3",
            "pen": 1,
            "damageType": "Energy",
            "qualities": [
              "Accurate"
            ],
            "craftsmanship": "Common",
            "rof": {
              "single": true,
              "burst": 0,
              "full": 0
            },
            "clip": {
              "max": 40,
              "value": 40
            }
          },
          {
            "name": "Lasgun",
            "class": "basic",
            "damage": "1d10+3",
            "pen": 0,
            "damageType": "Energy",
            "qualities": [
              "Reliable"
            ],
            "craftsmanship": "Common",
            "rof": {
              "single": true,
              "burst": 0,
              "full": 0
            },
            "clip": {
              "max": 60,
              "value": 60
            }
          },
          {
            "name": "Lasgun",
            "class": "basic",
            "damage": "1d10+3",
            "pen": 0,
            "damageType": "Energy",
            "qualities": [
              "Reliable"
            ],
            "craftsmanship": "Common",
            "rof": {
              "single": true,
              "burst": 0,
              "full": 0
            },
            "clip": {
              "max": 60,
              "value": 60
            }
          },
          {
            "name": "Laspistol",
            "class": "basic",
            "damage": "1d10+3",
            "pen": 0,
            "damageType": "Energy",
            "qualities": [
              "Reliable"
            ],
            "craftsmanship": "Common",
            "rof": {
              "single": true,
              "burst": 0,
              "full": 0
            },
            "clip": {
              "max": 60,
              "value": 60
            }
          }
        ],
        "armourItems": [],
        "gear": [
          {
            "name": "Long-Las",
            "equipped": true
          },
          {
            "name": "Coimbat Vest",
            "equipped": true
          },
          {
            "name": "Imperial Guard Flak Armor",
            "equipped": true
          },
          {
            "name": "Grapnel and Line",
            "equipped": true
          },
          {
            "name": "Lho Sticks",
            "equipped": true
          },
          {
            "name": "Magnoculars",
            "equipped": true
          },
          {
            "name": "Microbead",
            "equipped": true
          },
          {
            "name": "Backpack",
            "equipped": true
          },
          {
            "name": "Auspex",
            "equipped": true
          },
          {
            "name": "Photo-visor",
            "equipped": true
          },
          {
            "name": "Rotary Las Weapon",
            "equipped": true
          },
          {
            "name": "Necron Ambassador Disc",
            "equipped": true
          }
        ],
        "field": {
          "rating": 0,
          "overloadMax": 0
        },
        "source": {
          "adapter": "xlsx-campaign-v3",
          "file": "Reco Tamarin.xlsx",
          "importedAt": "2026-07-12T00:48:03.451Z",
          "unmapped": [
            "armour worn as items (the STATS AP scalar is the flat armour block)",
            "house content (Dramatic Moments, custom traits)",
            "weapon trainings"
          ]
        }
      }
    },
    {
      "id": "shas-ui-kai-ta-ran-y-eldi",
      "name": "Shas\u2019ui Kai ta ran Y\u2019eldi",
      "doc": {
        "schemaVersion": 3,
        "kind": "dh2.character",
        "system": "dh2",
        "name": "Shas\u2019ui Kai ta ran Y\u2019eldi",
        "characteristics": {
          "ws": {
            "base": 32,
            "advances": 0,
            "modifiers": []
          },
          "bs": {
            "base": 45,
            "advances": 5,
            "modifiers": []
          },
          "s": {
            "base": 8,
            "advances": 5,
            "modifiers": []
          },
          "t": {
            "base": 44,
            "advances": 0,
            "modifiers": []
          },
          "ag": {
            "base": 70,
            "advances": 0,
            "modifiers": []
          },
          "int": {
            "base": 38,
            "advances": 4,
            "modifiers": []
          },
          "per": {
            "base": 42,
            "advances": 4,
            "modifiers": []
          },
          "wp": {
            "base": 63,
            "advances": 0,
            "modifiers": []
          },
          "fel": {
            "base": 29,
            "advances": 1,
            "modifiers": []
          }
        },
        "unnatural": {},
        "armour": {
          "head": 4,
          "body": 4,
          "leftArm": 4,
          "rightArm": 4,
          "leftLeg": 4,
          "rightLeg": 4
        },
        "wounds": {
          "critical": 0,
          "current": 14,
          "max": 14
        },
        "fate": {
          "current": 4,
          "max": 7
        },
        "fatigue": {
          "current": 0
        },
        "skills": {
          "Acrobatics": {
            "advances": 3
          },
          "Athletics": {
            "advances": 2
          },
          "Awareness": {
            "advances": 4
          },
          "Charm": {
            "advances": 0
          },
          "Command": {
            "advances": 0
          },
          "Commerce": {
            "advances": 0
          },
          "Common Lore": {
            "specialities": {
              "Tau Empire": {
                "advances": 1
              }
            }
          },
          "Deceive": {
            "advances": 0
          },
          "Dodge": {
            "advances": 4
          },
          "Forbidden Lore": {
            "specialities": {
              "Tau": {
                "advances": 1,
                "modifiers": [
                  {
                    "value": 3,
                    "source": "sheet Misc column"
                  }
                ]
              },
              "Farsight Enclave": {
                "advances": 1
              }
            }
          },
          "Inquiry": {
            "advances": 0
          },
          "Interrogation": {
            "advances": 0
          },
          "Intimidate": {
            "advances": 0
          },
          "Linguistics": {
            "specialities": {
              "Tau": {
                "advances": 1
              }
            }
          },
          "Logic": {
            "advances": 1
          },
          "Medicae": {
            "advances": 0
          },
          "Navigate": {
            "specialities": {
              "Surface": {
                "advances": 1
              },
              "Stellar": {
                "advances": 1
              },
              "Warp": {
                "advances": 0
              }
            }
          },
          "Operate": {
            "specialities": {
              "Voidship": {
                "advances": 3
              },
              "Surface": {
                "advances": 1
              },
              "Aeronautica": {
                "advances": 1
              }
            }
          },
          "Parry": {
            "advances": 0
          },
          "Psyniscience": {
            "advances": 0
          },
          "Scholastic Lore": {
            "specialities": {
              "Tau Empire": {
                "advances": 2
              }
            }
          },
          "Scrutiny": {
            "advances": 1
          },
          "Security": {
            "advances": 1
          },
          "Sleight of Hand": {
            "advances": 1
          },
          "Stealth": {
            "advances": 1,
            "modifiers": [
              {
                "value": 30,
                "source": "sheet Misc column"
              }
            ]
          },
          "Survival": {
            "advances": 1
          },
          "Tech-Use": {
            "advances": 3,
            "modifiers": [
              {
                "value": 10,
                "source": "sheet Misc column"
              }
            ]
          }
        },
        "xp": {
          "total": 37e3,
          "ledger": [],
          "spent": 37e3
        },
        "aptitudes": [
          {
            "name": "Intelligence",
            "source": "Homeworld"
          },
          {
            "name": "Finesse",
            "source": "Background"
          },
          {
            "name": "BS",
            "source": "Void-Master"
          },
          {
            "name": "Fieldcraft (Fin Dupe)",
            "source": "Role"
          },
          {
            "name": "Agility",
            "source": "Role"
          },
          {
            "name": "Willpower",
            "source": "Role"
          },
          {
            "name": "Tech",
            "source": "Role"
          },
          {
            "name": "Perception",
            "source": "Role"
          }
        ],
        "tarot": {},
        "psy": {
          "rating": 0,
          "class": "none",
          "sustained": 0
        },
        "psychicPowers": [],
        "insanity": {
          "points": 13,
          "disorders": [
            "Mind-shaped (+30 to resist ethereals)"
          ]
        },
        "corruption": {
          "points": 0,
          "malignancies": [],
          "mutations": []
        },
        "criticalInjuries": [],
        "amputations": [],
        "talents": [
          "Hotshot Pilot",
          "Windstrider",
          "Fire Caste Weapon Training",
          "Marksman",
          "Rapid Reload",
          "Supporting Fire",
          "Unshakable Faith",
          "Target Selection",
          "Deathdealer",
          "Mighty Shot",
          "Step Aside",
          "Weapon Tech",
          "Inescapable Attack",
          "Damage Control",
          "Quick Draw",
          "Peer (Ogryn)",
          "Sniper Training (Tau)",
          "Precision Killer (Ranged)",
          "Preternatural Precision",
          "One shot one kill",
          "Bait the Trap",
          "Keen Intuition",
          "Sprint",
          "Disciple of Mont'ka",
          "Improved Initiative",
          "Eye of Vengeance",
          "Jaded",
          "Resistance (Fear)",
          "Adamantium Faith",
          "Resistance (Psychic Powers)",
          "Strong Minded",
          "Technology Triumphant",
          "+10 vs fear",
          "Personal Equipment",
          "Leap Up",
          "Catfall",
          "New Allies",
          "Tactical Flexibility",
          "Hard Target",
          "Favored Item",
          "Legendary Armament",
          "Entrant",
          "Line up the Shot"
        ],
        "traits": [],
        "conditions": [],
        "circumstances": [],
        "weapons": [
          {
            "name": "Brotherhood",
            "class": "basic",
            "damage": "2d10+3",
            "pen": 4,
            "damageType": "Energy",
            "qualities": [
              "Gyro-Stabilised",
              "Custom Grip",
              "Targeter"
            ],
            "craftsmanship": "Best",
            "rof": {
              "single": true,
              "burst": 2,
              "full": 4
            },
            "clip": {
              "max": 36,
              "value": 36
            }
          },
          {
            "name": "Tau Pulse Pistol",
            "class": "basic",
            "damage": "2d10+2",
            "pen": 4,
            "damageType": "Energy",
            "qualities": [
              "Gyro-Stabilised"
            ],
            "craftsmanship": "Common",
            "rof": {
              "single": true,
              "burst": 2,
              "full": 0
            },
            "clip": {
              "max": 16,
              "value": 16
            }
          }
        ],
        "armourItems": [],
        "gear": [
          {
            "name": "[G] Pulse Rifle",
            "equipped": true,
            "weight": 8
          },
          {
            "name": "Tau Photon Grenade x 3",
            "equipped": true,
            "weight": 1.5
          },
          {
            "name": "Tau Recon Armor",
            "equipped": true,
            "weight": 12
          },
          {
            "name": "* Microbead",
            "equipped": true
          },
          {
            "name": "* Translator Unit",
            "equipped": true
          },
          {
            "name": "* Blacksun Filter",
            "equipped": true
          },
          {
            "name": "[B] Pulse Pistol",
            "equipped": true,
            "weight": 3
          },
          {
            "name": "[C] Tau Longshot Pulse Rifle",
            "equipped": true
          },
          {
            "name": "Combitool",
            "equipped": true
          },
          {
            "name": "Vial of powder from Deadalus",
            "equipped": true
          },
          {
            "name": "3000 poke bucks",
            "equipped": true,
            "quantity": 3e3
          },
          {
            "name": "fishing rod (G)",
            "equipped": true
          },
          {
            "name": "spray bottle",
            "equipped": true
          },
          {
            "name": "poke shotgun",
            "equipped": true
          }
        ],
        "field": {
          "rating": 0,
          "overloadMax": 0
        },
        "source": {
          "adapter": "xlsx-campaign-v3",
          "file": "Shas\u2019ui Kai_ta_ran Y\u2019eldi (La_y_eldi).xlsx",
          "importedAt": "2026-07-12T00:48:03.175Z",
          "unmapped": [
            "armour is the STATS scalar applied to all locations",
            "armour worn as items (the STATS AP scalar is the flat armour block)",
            "house content (Dramatic Moments, custom traits)",
            "weapon trainings"
          ]
        }
      }
    },
    {
      "id": "uriel-yuri",
      "name": 'Uriel "Yuri"',
      "doc": {
        "schemaVersion": 3,
        "kind": "dh2.character",
        "system": "dh2",
        "name": 'Uriel "Yuri"',
        "characteristics": {
          "ws": {
            "base": 30,
            "advances": 0,
            "modifiers": []
          },
          "bs": {
            "base": 32,
            "advances": 0,
            "modifiers": []
          },
          "s": {
            "base": 15,
            "advances": 4,
            "modifiers": []
          },
          "t": {
            "base": 29,
            "advances": 3,
            "modifiers": []
          },
          "ag": {
            "base": 41,
            "advances": 0,
            "modifiers": []
          },
          "int": {
            "base": 35,
            "advances": 1,
            "modifiers": []
          },
          "per": {
            "base": 46,
            "advances": 3,
            "modifiers": []
          },
          "wp": {
            "base": 69,
            "advances": 0,
            "modifiers": []
          },
          "fel": {
            "base": 35,
            "advances": 1,
            "modifiers": []
          }
        },
        "unnatural": {},
        "armour": {
          "head": 0,
          "body": 0,
          "leftArm": 0,
          "rightArm": 0,
          "leftLeg": 0,
          "rightLeg": 0
        },
        "wounds": {
          "critical": 0,
          "current": 11,
          "max": 11
        },
        "fate": {
          "current": 4,
          "max": 4
        },
        "fatigue": {
          "current": 0
        },
        "skills": {
          "Acrobatics": {
            "advances": 1
          },
          "Athletics": {
            "advances": 1
          },
          "Awareness": {
            "advances": 1
          },
          "Charm": {
            "advances": 0
          },
          "Command": {
            "advances": 0
          },
          "Commerce": {
            "advances": 0
          },
          "Common Lore": {
            "specialities": {
              "Adeptus Astra Telepathica": {
                "advances": 1
              }
            }
          },
          "Deceive": {
            "advances": 0
          },
          "Dodge": {
            "advances": 1
          },
          "Forbidden Lore": {
            "specialities": {
              "Warp": {
                "advances": 2
              }
            }
          },
          "Inquiry": {
            "advances": 0
          },
          "Interrogation": {
            "advances": 1
          },
          "Intimidate": {
            "advances": 0
          },
          "Linguistics": {
            "specialities": {}
          },
          "Logic": {
            "advances": 0
          },
          "Medicae": {
            "advances": 0
          },
          "Navigate": {
            "specialities": {
              "Warp": {
                "advances": 0
              },
              "Stellar": {
                "advances": 0
              }
            }
          },
          "Operate": {
            "specialities": {
              "Aeronautica": {
                "advances": 0
              },
              "Void-Ship": {
                "advances": 0
              }
            }
          },
          "Parry": {
            "advances": 0
          },
          "Psyniscience": {
            "advances": 3
          },
          "Scholastic Lore": {
            "specialities": {
              "All": {
                "advances": 0
              }
            }
          },
          "Scrutiny": {
            "advances": 1
          },
          "Security": {
            "advances": 0
          },
          "Sleight of Hand": {
            "advances": 0
          },
          "Stealth": {
            "advances": 0
          },
          "Survival": {
            "advances": 0
          },
          "Tech-Use": {
            "advances": 0
          }
        },
        "xp": {
          "total": 18500,
          "ledger": [
            {
              "name": "PR3",
              "cost": 3,
              "source": "Creation"
            },
            {
              "name": "PR4",
              "cost": 4,
              "source": "Creation"
            },
            {
              "name": "C1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "C2",
              "cost": 2,
              "source": "Creation"
            },
            {
              "name": "C3",
              "cost": 3,
              "source": "Creation"
            },
            {
              "name": "C4",
              "cost": 4,
              "source": "Creation"
            },
            {
              "name": "PR5",
              "cost": 5,
              "source": "Creation"
            },
            {
              "name": "C1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "S1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "S2",
              "cost": 2,
              "source": "Creation"
            },
            {
              "name": "C3",
              "cost": 3,
              "source": "Creation"
            },
            {
              "name": "C1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "S1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "S1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "S1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "S1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "S1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "PR2",
              "cost": 2,
              "source": "Creation"
            },
            {
              "name": "S2",
              "cost": 2,
              "source": "Creation"
            },
            {
              "name": "C1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "C2",
              "cost": 2,
              "source": "Creation"
            },
            {
              "name": "C1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "S1",
              "cost": 1,
              "source": "Creation"
            },
            {
              "name": "C3",
              "cost": 3,
              "source": "Respec"
            },
            {
              "name": "S1",
              "cost": 1,
              "source": "Respec"
            },
            {
              "name": "S1",
              "cost": 1,
              "source": "Respec"
            },
            {
              "name": "S3",
              "cost": 3,
              "source": "Respec"
            },
            {
              "name": "S1",
              "cost": 1,
              "source": "Respec"
            },
            {
              "name": "S1",
              "cost": 1,
              "source": "Respec"
            },
            {
              "name": "S4",
              "cost": 4,
              "source": "Respec"
            },
            {
              "name": "C2",
              "cost": 2,
              "source": "Respec"
            },
            {
              "name": "S1",
              "cost": 1,
              "source": "Respec"
            },
            {
              "name": "C4",
              "cost": 4,
              "source": "Respec"
            },
            {
              "name": "C5",
              "cost": 5,
              "source": "Respec"
            },
            {
              "name": "C1",
              "cost": 1,
              "source": "Respec"
            },
            {
              "name": "S3",
              "cost": 3,
              "source": "Respec"
            },
            {
              "name": "C2",
              "cost": 2,
              "source": "Respec"
            },
            {
              "name": "C3",
              "cost": 3,
              "source": "Respec"
            },
            {
              "name": "PR6",
              "cost": 6,
              "source": "Respec"
            },
            {
              "name": "S2",
              "cost": 2,
              "source": "Respec"
            },
            {
              "name": "C4",
              "cost": 4,
              "source": "Respec"
            }
          ],
          "spent": 16750
        },
        "aptitudes": [
          {
            "name": "Willpower",
            "source": "Homeworld"
          },
          {
            "name": "Psyker",
            "source": "EA"
          },
          {
            "name": "Defense",
            "source": "Background"
          },
          {
            "name": "Intelligence",
            "source": "Role"
          },
          {
            "name": "Knowledge",
            "source": "Role"
          },
          {
            "name": "Perception",
            "source": "Role"
          },
          {
            "name": "Toughness",
            "source": "Choice"
          },
          {
            "name": "Agility",
            "source": "Choice"
          },
          "TALENTS and TRAITS",
          {
            "name": "Talent",
            "source": "Source"
          },
          {
            "name": "Resistance(Psychic Powers)",
            "source": "Role"
          },
          {
            "name": "Psyker (EA)",
            "source": "Role"
          },
          {
            "name": "Warp Sense",
            "source": "XP"
          },
          {
            "name": "Jaded",
            "source": "XP"
          },
          {
            "name": "Strong Minded",
            "source": "XP"
          },
          {
            "name": "Penitent Psyker",
            "source": "XP"
          },
          {
            "name": "Bastion of Iron Will",
            "source": "XP"
          },
          {
            "name": "Resistance (Fear)",
            "source": "XP"
          }
        ],
        "tarot": {},
        "psy": {
          "rating": 5,
          "class": "bound",
          "sustained": 0
        },
        "psychicPowers": [
          {
            "name": "Warp Perception",
            "equipped": true,
            "discipline": "Divination"
          },
          {
            "name": "Foreboding",
            "equipped": true,
            "discipline": "Divination"
          },
          {
            "name": "Manipulate Flame",
            "equipped": true,
            "discipline": "Pyromancy"
          },
          {
            "name": "Invigourate",
            "equipped": true,
            "discipline": "Biomancy"
          },
          {
            "name": "Smite",
            "equipped": true,
            "discipline": "Biomancy"
          },
          {
            "name": "Fire Shield",
            "equipped": true,
            "discipline": "Pyromancy"
          },
          {
            "name": "Telekinetic Control",
            "equipped": true,
            "discipline": "Telekinesis"
          },
          {
            "name": "Assail",
            "equipped": true,
            "discipline": "Telekinesis"
          },
          {
            "name": "Crush",
            "equipped": true,
            "discipline": "Telekinesis"
          },
          {
            "name": "Objuration Mechanicum",
            "equipped": true,
            "discipline": "Telekinesis"
          },
          {
            "name": "Shape Flesh",
            "equipped": true,
            "discipline": "Biomancy"
          },
          {
            "name": "Enfeeble",
            "equipped": true,
            "discipline": "Biomancy"
          }
        ],
        "insanity": {
          "points": 1,
          "disorders": []
        },
        "corruption": {
          "points": 9,
          "malignancies": [],
          "mutations": []
        },
        "criticalInjuries": [],
        "amputations": [],
        "talents": [],
        "traits": [],
        "conditions": [],
        "circumstances": [],
        "weapons": [
          {
            "name": "Laspistol",
            "class": "basic",
            "damage": "1d10+2",
            "pen": 0,
            "damageType": "Energy",
            "qualities": [
              "Reliable"
            ],
            "craftsmanship": "Common",
            "rof": {
              "single": true,
              "burst": 2,
              "full": 0
            },
            "clip": {
              "max": 30,
              "value": 30
            }
          }
        ],
        "armourItems": [],
        "gear": [
          {
            "name": "Laspistol",
            "equipped": true
          },
          {
            "name": "Psy Focus - Aquila hand wrap",
            "equipped": true
          },
          {
            "name": "Marine Armor",
            "equipped": true,
            "weight": 15
          },
          {
            "name": "Force Staff",
            "equipped": true
          },
          {
            "name": "Chameleoline Cloak",
            "equipped": true
          },
          {
            "name": "Micro-Bead",
            "equipped": true
          },
          {
            "name": "Stummer",
            "equipped": true
          },
          {
            "name": "Clip/Drop Harness",
            "equipped": true
          },
          {
            "name": "Grapnel & Line",
            "equipped": true
          },
          {
            "name": "Crystal Skull",
            "equipped": true
          },
          {
            "name": "Warp Chips",
            "equipped": true
          },
          {
            "name": "Smoke Grenades",
            "equipped": true
          }
        ],
        "field": {
          "rating": 0,
          "overloadMax": 0
        },
        "source": {
          "adapter": "xlsx-campaign-v3",
          "file": "Uriel.xlsx",
          "importedAt": "2026-07-12T00:48:03.815Z",
          "unmapped": [
            "armour is the STATS scalar applied to all locations",
            "armour worn as items (the STATS AP scalar is the flat armour block)",
            "house content (Dramatic Moments, custom traits)",
            "weapon trainings"
          ]
        }
      }
    }
  ];

  // api/data/chargen/pack.mjs
  var CHARGEN_PACK = {
    "packVersion": 1,
    "generatedAt": "2026-12-23T18:26:05.862Z",
    "corpus": {
      "system": "dark_heresy_2e",
      "commit": "9e52bde0c9a9cdb7b1204db31fcf409504d0173b"
    },
    "startingXp": 1e3,
    "aptitudes": [
      {
        "id": "general",
        "name": "General",
        "kind": "named"
      },
      {
        "id": "offence",
        "name": "Offence",
        "kind": "named"
      },
      {
        "id": "finesse",
        "name": "Finesse",
        "kind": "named"
      },
      {
        "id": "defence",
        "name": "Defence",
        "kind": "named"
      },
      {
        "id": "psyker",
        "name": "Psyker",
        "kind": "named"
      },
      {
        "id": "tech",
        "name": "Tech",
        "kind": "named"
      },
      {
        "id": "knowledge",
        "name": "Knowledge",
        "kind": "named"
      },
      {
        "id": "leadership",
        "name": "Leadership",
        "kind": "named"
      },
      {
        "id": "fieldcraft",
        "name": "Fieldcraft",
        "kind": "named"
      },
      {
        "id": "social",
        "name": "Social",
        "kind": "named"
      },
      {
        "id": "weapon_skill",
        "name": "Weapon Skill",
        "kind": "characteristic_based"
      },
      {
        "id": "ballistic_skill",
        "name": "Ballistic Skill",
        "kind": "characteristic_based"
      },
      {
        "id": "strength",
        "name": "Strength",
        "kind": "characteristic_based"
      },
      {
        "id": "toughness",
        "name": "Toughness",
        "kind": "characteristic_based"
      },
      {
        "id": "agility",
        "name": "Agility",
        "kind": "characteristic_based"
      },
      {
        "id": "intelligence",
        "name": "Intelligence",
        "kind": "characteristic_based"
      },
      {
        "id": "perception",
        "name": "Perception",
        "kind": "characteristic_based"
      },
      {
        "id": "willpower",
        "name": "Willpower",
        "kind": "characteristic_based"
      },
      {
        "id": "fellowship",
        "name": "Fellowship",
        "kind": "characteristic_based"
      }
    ],
    "characteristicAptitudes": {
      "ws": [
        "Weapon Skill",
        "Offence"
      ],
      "bs": [
        "Ballistic Skill",
        "Finesse"
      ],
      "s": [
        "Strength",
        "Offence"
      ],
      "t": [
        "Toughness",
        "Defence"
      ],
      "ag": [
        "Agility",
        "Finesse"
      ],
      "int": [
        "Intelligence",
        "Knowledge"
      ],
      "per": [
        "Perception",
        "Fieldcraft"
      ],
      "wil": [
        "Willpower",
        "Psyker"
      ],
      "fel": [
        "Fellowship",
        "Social"
      ]
    },
    "costs": {
      "characteristic": {
        "ranks": [
          "simple",
          "intermediate",
          "trained",
          "proficient",
          "expert"
        ],
        "matches_2": [
          100,
          250,
          500,
          750,
          1250
        ],
        "matches_1": [
          250,
          500,
          750,
          1e3,
          1500
        ],
        "matches_0": [
          500,
          750,
          1e3,
          1500,
          2500
        ]
      },
      "skill": {
        "ranks": [
          "known",
          "trained",
          "experienced",
          "veteran"
        ],
        "matches_2": [
          100,
          200,
          300,
          400
        ],
        "matches_1": [
          200,
          400,
          600,
          800
        ],
        "matches_0": [
          300,
          600,
          900,
          1200
        ]
      },
      "talent": {
        "tier_1": {
          "matches_2": 200,
          "matches_1": 300,
          "matches_0": 600
        },
        "tier_2": {
          "matches_2": 300,
          "matches_1": 450,
          "matches_0": 900
        },
        "tier_3": {
          "matches_2": 400,
          "matches_1": 600,
          "matches_0": 1200
        }
      },
      "psyRating": {
        "formula": "cost_xp = 200 * new_psy_rating",
        "perRating": 200
      }
    },
    "homeworlds": [
      {
        "id": "feral_world",
        "ref": "dh2:home_world:feral_world",
        "name": "Feral World",
        "characteristicModifiers": {
          "S": 3,
          "T": 3,
          "Inf": -3
        },
        "fateThreshold": 2,
        "emperorsBlessing": 3,
        "bonusName": "The Old Ways",
        "aptitude": "Toughness",
        "woundsFormula": "9+1d5",
        "recommendedBackgrounds": [
          "Adeptus Arbites",
          "Adeptus Astra Telepathica",
          "Imperial Guard",
          "Outcast"
        ],
        "_source": "src_dh2_core_p33",
        "_book_page": 32,
        "citation": {
          "book": "Core Rulebook",
          "page": 32,
          "source": "src_dh2_core_p33"
        }
      },
      {
        "id": "forge_world",
        "ref": "dh2:home_world:forge_world",
        "name": "Forge World",
        "characteristicModifiers": {
          "Int": 3,
          "T": 3,
          "Fel": -3
        },
        "fateThreshold": 3,
        "emperorsBlessing": 8,
        "bonusName": "Omnissiah\u2019s Chosen",
        "aptitude": "Intelligence",
        "woundsFormula": "8+1d5",
        "recommendedBackgrounds": [
          "Adeptus Administratum",
          "Adeptus Arbites",
          "Adeptus Mechanicus",
          "Imperial Guard"
        ],
        "_source": "src_dh2_core_p35",
        "_book_page": 34,
        "citation": {
          "book": "Core Rulebook",
          "page": 34,
          "source": "src_dh2_core_p35"
        }
      },
      {
        "id": "highborn",
        "ref": "dh2:home_world:highborn",
        "name": "Highborn",
        "characteristicModifiers": {
          "Fel": 3,
          "Inf": 3,
          "T": -3
        },
        "fateThreshold": 4,
        "emperorsBlessing": 10,
        "bonusName": "Breeding Counts",
        "aptitude": "Fellowship",
        "woundsFormula": "9+1d5",
        "recommendedBackgrounds": [
          "Adeptus Administratum",
          "Adeptus Arbites",
          "Adeptus Astra Telepathica",
          "Adeptus Ministorum"
        ],
        "_source": "src_dh2_core_p37",
        "_book_page": 36,
        "citation": {
          "book": "Core Rulebook",
          "page": 36,
          "source": "src_dh2_core_p37"
        }
      },
      {
        "id": "hive_world",
        "ref": "dh2:home_world:hive_world",
        "name": "Hive World",
        "characteristicModifiers": {
          "Ag": 3,
          "Per": 3,
          "WP": -3
        },
        "fateThreshold": 2,
        "emperorsBlessing": 6,
        "bonusName": "Teeming Masses in Metal Mountains",
        "aptitude": "Perception",
        "woundsFormula": "8+1d5",
        "recommendedBackgrounds": [
          "Adeptus Arbites",
          "Adeptus Mechanicus",
          "Imperial Guard",
          "Outcast"
        ],
        "_source": "src_dh2_core_p39",
        "_book_page": 38,
        "citation": {
          "book": "Core Rulebook",
          "page": 38,
          "source": "src_dh2_core_p39"
        }
      },
      {
        "id": "shrine_world",
        "ref": "dh2:home_world:shrine_world",
        "name": "Shrine World",
        "characteristicModifiers": {
          "Fel": 3,
          "WP": 3,
          "Per": -3
        },
        "fateThreshold": 3,
        "emperorsBlessing": 6,
        "bonusName": "Faith in the Creed",
        "aptitude": "Willpower",
        "woundsFormula": "7+1d5",
        "recommendedBackgrounds": [
          "Adeptus Administratum",
          "Adeptus Arbites",
          "Adeptus Ministorum",
          "Imperial Guard"
        ],
        "_source": "src_dh2_core_p41",
        "_book_page": 40,
        "citation": {
          "book": "Core Rulebook",
          "page": 40,
          "source": "src_dh2_core_p41"
        }
      },
      {
        "id": "voidborn",
        "ref": "dh2:home_world:voidborn",
        "name": "Voidborn",
        "characteristicModifiers": {
          "Int": 3,
          "WP": 3,
          "S": -3
        },
        "fateThreshold": 3,
        "emperorsBlessing": 5,
        "bonusName": "Child of the Dark",
        "aptitude": "Intelligence",
        "woundsFormula": "7+1d5",
        "recommendedBackgrounds": [
          "Adeptus Astra Telepathica",
          "Adeptus Mechanicus",
          "Adeptus Ministorum",
          "Outcast"
        ],
        "_source": "src_dh2_core_p43",
        "_book_page": 42,
        "citation": {
          "book": "Core Rulebook",
          "page": 42,
          "source": "src_dh2_core_p43"
        }
      },
      {
        "id": "agri_world",
        "ref": "dh2:home_world:agri_world",
        "name": "Agri-World",
        "characteristicModifiers": {
          "Fel": 3,
          "S": 3,
          "Ag": -3
        },
        "fateThreshold": 2,
        "emperorsBlessing": 7,
        "bonusName": "Strength from the Land",
        "aptitude": "Strength",
        "woundsFormula": "8+1d5",
        "recommendedBackgrounds": [
          "Adeptus Mechanicus",
          "Adeptus Ministorum",
          "Imperial Guard",
          "Mutant"
        ],
        "_source": "src_dh2_within_p25",
        "_book_page": 24,
        "citation": {
          "book": "Enemies Within",
          "page": 24,
          "source": "src_dh2_within_p25"
        }
      },
      {
        "id": "feudal_world",
        "ref": "dh2:home_world:feudal_world",
        "name": "Feudal World",
        "characteristicModifiers": {
          "Per": 3,
          "WS": 3,
          "Int": -3
        },
        "fateThreshold": 3,
        "emperorsBlessing": 6,
        "bonusName": "At Home in Armour",
        "aptitude": "Weapon Skill",
        "woundsFormula": "9+1d5",
        "recommendedBackgrounds": [
          "Adepta Sororitas",
          "Adeptus Administratum",
          "Adeptus Ministorum",
          "Imperial Guard"
        ],
        "_source": "src_dh2_within_p27",
        "_book_page": 26,
        "citation": {
          "book": "Enemies Within",
          "page": 26,
          "source": "src_dh2_within_p27"
        }
      },
      {
        "id": "frontier_world",
        "ref": "dh2:home_world:frontier_world",
        "name": "Frontier World",
        "characteristicModifiers": {
          "BS": 3,
          "Per": 3,
          "Fel": -3
        },
        "fateThreshold": 3,
        "emperorsBlessing": 7,
        "bonusName": "Rely on None but Yourself",
        "aptitude": "Ballistic Skill",
        "woundsFormula": "7+1d5",
        "recommendedBackgrounds": [
          "Adeptus Arbites",
          "Adeptus Astra Telepathica",
          "Mutant",
          "Outcast"
        ],
        "_source": "src_dh2_within_p29",
        "_book_page": 28,
        "citation": {
          "book": "Enemies Within",
          "page": 28,
          "source": "src_dh2_within_p29"
        }
      },
      {
        "id": "death_world",
        "ref": "dh2:home_world:death_world",
        "name": "Death World",
        "characteristicModifiers": {
          "Ag": 3,
          "Per": 3,
          "Fel": -3
        },
        "fateThreshold": 2,
        "emperorsBlessing": 5,
        "bonusName": "Survivor's Paranoia",
        "aptitude": "Fieldcraft",
        "woundsFormula": "9+1d5",
        "recommendedBackgrounds": [
          "Adeptus Arbites",
          "Adeptus Mechanicus",
          "Adeptus Ministorum",
          "Imperial Guard"
        ],
        "_source": "src_dh2_without_p27",
        "_book_page": 26,
        "citation": {
          "book": "Enemies Without",
          "page": 26,
          "source": "src_dh2_without_p27"
        }
      },
      {
        "id": "garden_world",
        "ref": "dh2:home_world:garden_world",
        "name": "Garden World",
        "characteristicModifiers": {
          "Fel": 3,
          "Ag": 3,
          "T": -3
        },
        "fateThreshold": 2,
        "emperorsBlessing": 4,
        "bonusName": "Serenity of the Green",
        "aptitude": "Social",
        "woundsFormula": "7+1d5",
        "recommendedBackgrounds": [
          "Adeptus Administratum",
          "Adeptus Astra Telepathica",
          "Adeptus Ministorum",
          "Rogue Trader Fleet"
        ],
        "_source": "src_dh2_without_p29",
        "_book_page": 28,
        "citation": {
          "book": "Enemies Without",
          "page": 28,
          "source": "src_dh2_without_p29"
        }
      },
      {
        "id": "research_station",
        "ref": "dh2:home_world:research_station",
        "name": "Research Station",
        "characteristicModifiers": {
          "Int": 3,
          "Per": 3,
          "Fel": -3
        },
        "fateThreshold": 3,
        "emperorsBlessing": 8,
        "bonusName": "Pursuit of Data",
        "aptitude": "Knowledge",
        "woundsFormula": "8+1d5",
        "recommendedBackgrounds": [
          "Adeptus Administratum",
          "Adeptus Astra Telepathica",
          "Adeptus Mechanicus",
          "Mutant"
        ],
        "_source": "src_dh2_without_p31",
        "_book_page": 30,
        "citation": {
          "book": "Enemies Without",
          "page": 30,
          "source": "src_dh2_without_p31"
        }
      },
      {
        "id": "daemon_world",
        "ref": "dh2:home_world:daemon_world",
        "name": "Daemon World",
        "characteristicModifiers": {
          "WP": 3,
          "Per": 3,
          "Fel": -3
        },
        "fateThreshold": 3,
        "emperorsBlessing": 4,
        "bonusName": "Touched by the Warp",
        "aptitude": "Willpower",
        "woundsFormula": "7+1d5",
        "recommendedBackgrounds": [
          "Adeptus Astra Telepathica",
          "Adeptus Ministorum",
          "Exorcised",
          "Outcast"
        ],
        "_source": "src_dh2_beyond_p27",
        "_book_page": 26,
        "citation": {
          "book": "Enemies Beyond",
          "page": 26,
          "source": "src_dh2_beyond_p27"
        }
      },
      {
        "id": "penal_colony",
        "ref": "dh2:home_world:penal_colony",
        "name": "Penal Colony",
        "characteristicModifiers": {
          "T": 3,
          "Per": 3,
          "Inf": -3
        },
        "fateThreshold": 3,
        "emperorsBlessing": 8,
        "bonusName": "Finger on the Pulse",
        "aptitude": "Toughness",
        "woundsFormula": "10+1d5",
        "recommendedBackgrounds": [
          "Adeptus Administratum",
          "Adeptus Ministorum",
          "Imperial Guard",
          "Outcast"
        ],
        "_source": "src_dh2_beyond_p29",
        "_book_page": 28,
        "citation": {
          "book": "Enemies Beyond",
          "page": 28,
          "source": "src_dh2_beyond_p29"
        }
      },
      {
        "id": "quarantine_world",
        "ref": "dh2:home_world:quarantine_world",
        "name": "Quarantine World",
        "characteristicModifiers": {
          "BS": 3,
          "Int": 3,
          "S": -3
        },
        "fateThreshold": 3,
        "emperorsBlessing": 9,
        "bonusName": "Secretive by Nature",
        "aptitude": "Fieldcraft",
        "woundsFormula": "8+1d5",
        "recommendedBackgrounds": [
          "Adeptus Arbites",
          "Adeptus Mechanicus",
          "Imperial Guard",
          "Outcast"
        ],
        "_source": "src_dh2_beyond_p31",
        "_book_page": 30,
        "citation": {
          "book": "Enemies Beyond",
          "page": 30,
          "source": "src_dh2_beyond_p31"
        }
      }
    ],
    "backgrounds": [
      {
        "id": "adeptus_administratum",
        "ref": "dh2:background:adeptus_administratum",
        "name": "Adeptus Administratum",
        "skillsGranted": [
          "Commerce or Medicae",
          "Common Lore (Adeptus Administratum)",
          "Linguistics (High Gothic)",
          "Logic",
          "Scholastic Lore (Pick One)"
        ],
        "talentsGranted": [
          "Weapon Training (Las or Solid Projectile)"
        ],
        "startingAptitude": "Knowledge or Social",
        "startingEquipmentClass": "Adeptus Administratum",
        "startingEquipment": [
          "Laspistol or stub automatic",
          "Imperial robes",
          "autoquill",
          "chrono",
          "dataslate",
          "medi-kit"
        ],
        "_source": "src_dh2_core_p47",
        "_book_page": 46,
        "citation": {
          "book": "Core Rulebook",
          "page": 46,
          "source": "src_dh2_core_p47"
        }
      },
      {
        "id": "adeptus_arbites",
        "ref": "dh2:background:adeptus_arbites",
        "name": "Adeptus Arbites",
        "skillsGranted": [
          "Awareness",
          "Common Lore (Adeptus Arbites, Underworld)",
          "Inquiry or Interrogation",
          "Intimidate",
          "Scrutiny"
        ],
        "talentsGranted": [
          "Weapon Training (Shock or Solid Projectile)"
        ],
        "startingAptitude": "Offence or Defence",
        "startingEquipmentClass": "Adeptus Arbites",
        "startingEquipment": [
          "Shotgun or shock maul",
          "Enforcer light carapace armour or carapace chestplate",
          "3 doses of stimm",
          "manacles",
          "12 lho sticks"
        ],
        "_source": "src_dh2_core_p49",
        "_book_page": 48,
        "citation": {
          "book": "Core Rulebook",
          "page": 48,
          "source": "src_dh2_core_p49"
        }
      },
      {
        "id": "adeptus_astra_telepathica",
        "ref": "dh2:background:adeptus_astra_telepathica",
        "name": "Adeptus Astra Telepathica",
        "skillsGranted": [
          "Awareness",
          "Common Lore (Adeptus Astra Telepathica)",
          "Deceive or Interrogation",
          "Forbidden Lore (the Warp)",
          "Psyniscience or Scrutiny"
        ],
        "talentsGranted": [
          "Weapon Training (Las, Low-Tech)"
        ],
        "startingAptitude": "Defence or Psyker",
        "startingEquipmentClass": "Adeptus Astra Telepathica",
        "startingEquipment": [
          "Laspistol",
          "staff or whip",
          "light flak cloak or flak vest",
          "micro-bead or psy focus"
        ],
        "_source": "src_dh2_core_p51",
        "_book_page": 50,
        "citation": {
          "book": "Core Rulebook",
          "page": 50,
          "source": "src_dh2_core_p51"
        }
      },
      {
        "id": "adeptus_mechanicus",
        "ref": "dh2:background:adeptus_mechanicus",
        "name": "Adeptus Mechanicus",
        "skillsGranted": [
          "Awareness or Operate (Pick One)",
          "Common Lore (Adeptus Mechanicus)",
          "Logic",
          "Security",
          "Tech-Use"
        ],
        "talentsGranted": [
          "Mechadendrite Use (Utility)",
          "Weapon Training (Solid Projectile)"
        ],
        "startingAptitude": "Knowledge or Tech",
        "startingEquipmentClass": "Adeptus Mechanicus",
        "startingEquipment": [
          "Autogun or hand cannon",
          "monotask servo-skull (utility) or optical mechadendrite",
          "Imperial robes",
          "2 vials of sacred unguents"
        ],
        "_source": "src_dh2_core_p53",
        "_book_page": 52,
        "citation": {
          "book": "Core Rulebook",
          "page": 52,
          "source": "src_dh2_core_p53"
        }
      },
      {
        "id": "adeptus_ministorum",
        "ref": "dh2:background:adeptus_ministorum",
        "name": "Adeptus Ministorum",
        "skillsGranted": [
          "Charm",
          "Command",
          "Common Lore (Adeptus Ministorum)",
          "Inquiry or Scrutiny",
          "Linguistics (High Gothic)"
        ],
        "talentsGranted": [
          "Weapon Training (Flame) or Weapon Training (Low-Tech, Solid Projectile)"
        ],
        "startingAptitude": "Leadership or Social",
        "startingEquipmentClass": "Adeptus Ministorum",
        "startingEquipment": [
          "Hand flamer (or warhammer and stub revolver)",
          "Imperial robes or flak vest",
          "backpack",
          "glow-globe",
          "monotask servo-skull (laud hailer)"
        ],
        "_source": "src_dh2_core_p55",
        "_book_page": 54,
        "citation": {
          "book": "Core Rulebook",
          "page": 54,
          "source": "src_dh2_core_p55"
        }
      },
      {
        "id": "imperial_guard",
        "ref": "dh2:background:imperial_guard",
        "name": "Imperial Guard",
        "skillsGranted": [
          "Athletics",
          "Command",
          "Common Lore (Imperial Guard)",
          "Medicae or Operate (Surface)",
          "Navigate (Surface)"
        ],
        "talentsGranted": [
          "Weapon Training (Las, Low-Tech)"
        ],
        "startingAptitude": "Fieldcraft or Leadership",
        "startingEquipmentClass": "Imperial Guard",
        "startingEquipment": [
          "Lasgun (or laspistol and sword)",
          "combat vest",
          "Imperial Guard flak armour",
          "grapnel and line",
          "12 lho sticks",
          "magnoculars"
        ],
        "_source": "src_dh2_core_p57",
        "_book_page": 56,
        "citation": {
          "book": "Core Rulebook",
          "page": 56,
          "source": "src_dh2_core_p57"
        }
      },
      {
        "id": "outcast",
        "ref": "dh2:background:outcast",
        "name": "Outcast",
        "skillsGranted": [
          "Acrobatics or Sleight of Hand",
          "Common Lore (Underworld)",
          "Deceive",
          "Dodge",
          "Stealth"
        ],
        "talentsGranted": [
          "Weapon Training (Chain, and Las or Solid Projectile)"
        ],
        "startingAptitude": "Fieldcraft or Social",
        "startingEquipmentClass": "Outcast",
        "startingEquipment": [
          "Autopistol or laspistol",
          "chainsword",
          "armoured bodyglove or flak vest",
          "injector",
          "2 doses of obscura or slaught"
        ],
        "_source": "src_dh2_core_p59",
        "_book_page": 58,
        "citation": {
          "book": "Core Rulebook",
          "page": 58,
          "source": "src_dh2_core_p59"
        }
      },
      {
        "id": "adepta_sororitas",
        "ref": "dh2:background:adepta_sororitas",
        "name": "Adepta Sororitas",
        "skillsGranted": [
          "Athletics",
          "Charm or Intimidate",
          "Common Lore (Adepta Sororitas)",
          "Linguistics (High Gothic)",
          "Medicae or Parry"
        ],
        "talentsGranted": [
          "Weapon Training (Flame or Las, Chain)"
        ],
        "startingAptitude": "Offence or Social",
        "startingEquipmentClass": "Adepta Sororitas",
        "startingEquipment": [
          "Hand flamer or laspistol",
          "chainblade",
          "armoured bodyglove",
          "chrono",
          "dataslate",
          "stablight",
          "micro-bead"
        ],
        "_source": "src_dh2_within_p31",
        "_book_page": 30,
        "citation": {
          "book": "Enemies Within",
          "page": 30,
          "source": "src_dh2_within_p31"
        }
      },
      {
        "id": "mutant",
        "ref": "dh2:background:mutant",
        "name": "Mutant",
        "skillsGranted": [
          "Acrobatics or Athletics",
          "Awareness",
          "Deceive or Intimidate",
          "Forbidden Lore (Mutants)",
          "Survival"
        ],
        "talentsGranted": [
          "Weapon Training (Low-Tech, Solid Projectile)"
        ],
        "startingAptitude": "Fieldcraft or Offence",
        "startingEquipmentClass": "Mutant",
        "startingEquipment": [
          "Shotgun (or stub revolver and great weapon)",
          "grapnel and line",
          "heavy leathers",
          "combat vest",
          "2 doses of stimm"
        ],
        "_source": "src_dh2_within_p33",
        "_book_page": 32,
        "citation": {
          "book": "Enemies Within",
          "page": 32,
          "source": "src_dh2_within_p33"
        }
      },
      {
        "id": "heretek",
        "ref": "dh2:background:heretek",
        "name": "Heretek",
        "skillsGranted": [
          "Deceive or Inquiry",
          "Forbidden Lore (pick one)",
          "Medicae or Security",
          "Tech-Use",
          "Trade (pick one)"
        ],
        "talentsGranted": [
          "Weapon Training (Solid Projectile)"
        ],
        "startingAptitude": "Finesse or Tech",
        "startingEquipmentClass": "Heretek",
        "startingEquipment": [
          "Stub revolver with 2 extra clips of Expander bullets or Man-Stopper rounds",
          "1 web grenade",
          "combi-tool",
          "flak cloak",
          "filtration plugs",
          "1 dose of de-tox",
          "dataslate",
          "stablight"
        ],
        "_source": "src_dh2_without_p33",
        "_book_page": 32,
        "citation": {
          "book": "Enemies Without",
          "page": 32,
          "source": "src_dh2_without_p33"
        }
      },
      {
        "id": "imperial_navy",
        "ref": "dh2:background:imperial_navy",
        "name": "Imperial Navy",
        "skillsGranted": [
          "Athletics",
          "Command or Intimidate",
          "Common Lore (Imperial Navy)",
          "Navigate (Stellar)",
          "Operate (Aeronautica or Voidship)"
        ],
        "talentsGranted": [
          "Weapon Training (Chain or Shock, Solid Projectile)"
        ],
        "startingAptitude": "Offence or Tech",
        "startingEquipmentClass": "Imperial Navy",
        "startingEquipment": [
          "Combat shotgun or hand cannon",
          "chainsword or shock whip",
          "flak coat",
          "rebreather",
          "micro-bead"
        ],
        "_source": "src_dh2_without_p35",
        "_book_page": 34,
        "citation": {
          "book": "Enemies Without",
          "page": 34,
          "source": "src_dh2_without_p35"
        }
      },
      {
        "id": "rogue_trader_fleet",
        "ref": "dh2:background:rogue_trader_fleet",
        "name": "Rogue Trader Fleet",
        "skillsGranted": [
          "Charm or Scrutiny",
          "Commerce",
          "Common Lore (Rogue Traders)",
          "Linguistics (pick one alien language)",
          "Operate (Surface or Aeronautica)"
        ],
        "talentsGranted": [
          "Weapon Training (Las or Solid Projectile, Shock)"
        ],
        "startingAptitude": "Finesse or Social",
        "startingEquipmentClass": "Rogue Trader Fleet",
        "startingEquipment": [
          "Laspistol or autopistol (fitted with Compact weapon upgrade)",
          "shock maul",
          "mesh cloak or carapace chestplate",
          "auspex",
          "chrono"
        ],
        "_source": "src_dh2_without_p37",
        "_book_page": 36,
        "citation": {
          "book": "Enemies Without",
          "page": 36,
          "source": "src_dh2_without_p37"
        }
      }
    ],
    "roles": [
      {
        "id": "assassin",
        "ref": "dh2:role:assassin",
        "name": "Assassin",
        "roleAptitudes": [
          "Agility",
          "Ballistic Skill or Weapon Skill",
          "Fieldcraft",
          "Finesse",
          "Perception"
        ],
        "roleTalentChoice": [
          "Jaded",
          "Leap Up"
        ],
        "roleBonusName": "Sure Kill",
        "_source": "src_dh2_core_p63",
        "_book_page": 62,
        "citation": {
          "book": "Core Rulebook",
          "page": 62,
          "source": "src_dh2_core_p63"
        }
      },
      {
        "id": "chirurgeon",
        "ref": "dh2:role:chirurgeon",
        "name": "Chirurgeon",
        "roleAptitudes": [
          "Fieldcraft",
          "Intelligence",
          "Knowledge",
          "Strength",
          "Toughness"
        ],
        "roleTalentChoice": [
          "Resistance (Pick One)",
          "Takedown"
        ],
        "roleBonusName": "Dedicated Healer",
        "_source": "src_dh2_core_p65",
        "_book_page": 64,
        "citation": {
          "book": "Core Rulebook",
          "page": 64,
          "source": "src_dh2_core_p65"
        }
      },
      {
        "id": "desperado",
        "ref": "dh2:role:desperado",
        "name": "Desperado",
        "roleAptitudes": [
          "Agility",
          "Ballistic Skill",
          "Defence",
          "Fellowship",
          "Finesse"
        ],
        "roleTalentChoice": [
          "Catfall",
          "Quick Draw"
        ],
        "roleBonusName": "Move and Shoot",
        "_source": "src_dh2_core_p67",
        "_book_page": 66,
        "citation": {
          "book": "Core Rulebook",
          "page": 66,
          "source": "src_dh2_core_p67"
        }
      },
      {
        "id": "hierophant",
        "ref": "dh2:role:hierophant",
        "name": "Hierophant",
        "roleAptitudes": [
          "Fellowship",
          "Offence",
          "Social",
          "Toughness",
          "Willpower"
        ],
        "roleTalentChoice": [
          "Double Team",
          "Hatred (Pick One)"
        ],
        "roleBonusName": "Sway the Masses",
        "_source": "src_dh2_core_p69",
        "_book_page": 68,
        "citation": {
          "book": "Core Rulebook",
          "page": 68,
          "source": "src_dh2_core_p69"
        }
      },
      {
        "id": "mystic",
        "ref": "dh2:role:mystic",
        "name": "Mystic",
        "roleAptitudes": [
          "Defence",
          "Intelligence",
          "Knowledge",
          "Perception",
          "Willpower"
        ],
        "roleTalentChoice": [
          "Resistance (Psychic Powers)",
          "Warp Sense"
        ],
        "roleBonusName": "Stare into the Warp",
        "_source": "src_dh2_core_p71",
        "_book_page": 70,
        "citation": {
          "book": "Core Rulebook",
          "page": 70,
          "source": "src_dh2_core_p71"
        }
      },
      {
        "id": "sage",
        "ref": "dh2:role:sage",
        "name": "Sage",
        "roleAptitudes": [
          "Intelligence",
          "Knowledge",
          "Perception",
          "Tech",
          "Willpower"
        ],
        "roleTalentChoice": [
          "Ambidextrous",
          "Clues from the Crowds"
        ],
        "roleBonusName": "Quest for Knowledge",
        "_source": "src_dh2_core_p73",
        "_book_page": 72,
        "citation": {
          "book": "Core Rulebook",
          "page": 72,
          "source": "src_dh2_core_p73"
        }
      },
      {
        "id": "seeker",
        "ref": "dh2:role:seeker",
        "name": "Seeker",
        "roleAptitudes": [
          "Fellowship",
          "Intelligence",
          "Perception",
          "Social",
          "Tech"
        ],
        "roleTalentChoice": [
          "Keen Intuition",
          "Disarm"
        ],
        "roleBonusName": "Nothing Escapes My Sight",
        "_source": "src_dh2_core_p75",
        "_book_page": 74,
        "citation": {
          "book": "Core Rulebook",
          "page": 74,
          "source": "src_dh2_core_p75"
        }
      },
      {
        "id": "warrior",
        "ref": "dh2:role:warrior",
        "name": "Warrior",
        "roleAptitudes": [
          "Ballistic Skill",
          "Defence",
          "Offence",
          "Strength",
          "Weapon Skill"
        ],
        "roleTalentChoice": [
          "Iron Jaw",
          "Rapid Reload"
        ],
        "roleBonusName": "Expert at Violence",
        "_source": "src_dh2_core_p77",
        "_book_page": 76,
        "citation": {
          "book": "Core Rulebook",
          "page": 76,
          "source": "src_dh2_core_p77"
        }
      },
      {
        "id": "fanatic",
        "ref": "dh2:role:fanatic",
        "name": "Fanatic",
        "roleAptitudes": [
          "Leadership",
          "Offence",
          "Toughness",
          "Weapon Skill",
          "Willpower"
        ],
        "roleTalentChoice": [
          "Deny the Witch",
          "Jaded"
        ],
        "roleBonusName": "Death to All Who Oppose Me!",
        "_source": "src_dh2_within_p35",
        "_book_page": 34,
        "citation": {
          "book": "Enemies Within",
          "page": 34,
          "source": "src_dh2_within_p35"
        }
      },
      {
        "id": "penitent",
        "ref": "dh2:role:penitent",
        "name": "Penitent",
        "roleAptitudes": [
          "Agility",
          "Fieldcraft",
          "Intelligence",
          "Offence",
          "Toughness"
        ],
        "roleTalentChoice": [
          "Die Hard",
          "Flagellant"
        ],
        "roleBonusName": "Cleansing Pain",
        "_source": "src_dh2_within_p37",
        "_book_page": 36,
        "citation": {
          "book": "Enemies Within",
          "page": 36,
          "source": "src_dh2_within_p37"
        }
      },
      {
        "id": "ace",
        "ref": "dh2:role:ace",
        "name": "Ace",
        "roleAptitudes": [
          "Agility",
          "Finesse",
          "Perception",
          "Tech",
          "Willpower"
        ],
        "roleTalentChoice": [
          "Hard Target",
          "Hotshot Pilot"
        ],
        "roleBonusName": "Right Stuff",
        "_source": "src_dh2_without",
        "citation": {
          "book": "Enemies Without",
          "page": null,
          "source": "src_dh2_without"
        }
      }
    ],
    "talents": [
      {
        "id": "ambidextrous",
        "ref": "dh2:talent:ambidextrous",
        "name": "Ambidextrous",
        "tier": 1,
        "aptitudes": [
          "Weapon Skill",
          "Ballistic Skill"
        ],
        "prerequisites": [
          "Agility 30"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p124",
        "_book_page": 123,
        "citation": {
          "book": "Core Rulebook",
          "page": 123,
          "source": "src_dh2_core_p124"
        }
      },
      {
        "id": "blind_fighting",
        "ref": "dh2:talent:blind_fighting",
        "name": "Blind Fighting",
        "tier": 1,
        "aptitudes": [
          "Perception",
          "Fieldcraft"
        ],
        "prerequisites": [
          "Perception 30"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p124",
        "_book_page": 123,
        "citation": {
          "book": "Core Rulebook",
          "page": 123,
          "source": "src_dh2_core_p124"
        }
      },
      {
        "id": "catfall",
        "ref": "dh2:talent:catfall",
        "name": "Catfall",
        "tier": 1,
        "aptitudes": [
          "Agility",
          "Fieldcraft"
        ],
        "prerequisites": [
          "Agility 30"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p125",
        "_book_page": 124,
        "citation": {
          "book": "Core Rulebook",
          "page": 124,
          "source": "src_dh2_core_p125"
        }
      },
      {
        "id": "clues_from_the_crowds",
        "ref": "dh2:talent:clues_from_the_crowds",
        "name": "Clues from the Crowds",
        "tier": 1,
        "aptitudes": [
          "General",
          "Social"
        ],
        "prerequisites": [
          "Fellowship 30"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p125",
        "_book_page": 124,
        "citation": {
          "book": "Core Rulebook",
          "page": 124,
          "source": "src_dh2_core_p125"
        }
      },
      {
        "id": "die_hard",
        "ref": "dh2:talent:die_hard",
        "name": "Die Hard",
        "tier": 1,
        "aptitudes": [
          "Willpower",
          "Defence"
        ],
        "prerequisites": [
          "Willpower 40"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p126",
        "_book_page": 125,
        "citation": {
          "book": "Core Rulebook",
          "page": 125,
          "source": "src_dh2_core_p126"
        }
      },
      {
        "id": "disarm",
        "ref": "dh2:talent:disarm",
        "name": "Disarm",
        "tier": 1,
        "aptitudes": [
          "Weapon Skill",
          "Defence"
        ],
        "prerequisites": [
          "Agility 30"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p126",
        "_book_page": 125,
        "citation": {
          "book": "Core Rulebook",
          "page": 125,
          "source": "src_dh2_core_p126"
        }
      },
      {
        "id": "double_team",
        "ref": "dh2:talent:double_team",
        "name": "Double Team",
        "tier": 1,
        "aptitudes": [
          "General",
          "Offence"
        ],
        "prerequisites": [],
        "specialist": false,
        "_source": "src_dh2_core_p127",
        "_book_page": 126,
        "citation": {
          "book": "Core Rulebook",
          "page": 126,
          "source": "src_dh2_core_p127"
        }
      },
      {
        "id": "enemy",
        "ref": "dh2:talent:enemy",
        "name": "Enemy",
        "tier": 1,
        "aptitudes": [
          "General",
          "Social"
        ],
        "prerequisites": [],
        "specialist": true,
        "_source": "src_dh2_core_p127",
        "_book_page": 126,
        "citation": {
          "book": "Core Rulebook",
          "page": 126,
          "source": "src_dh2_core_p127"
        }
      },
      {
        "id": "ferric_summons",
        "ref": "dh2:talent:ferric_summons",
        "name": "Ferric Summons",
        "tier": 1,
        "aptitudes": [
          "Willpower",
          "Tech"
        ],
        "prerequisites": [
          "Ferric Lure Implants",
          "Mechanicus Implants"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p128",
        "_book_page": 127,
        "citation": {
          "book": "Core Rulebook",
          "page": 127,
          "source": "src_dh2_core_p128"
        }
      },
      {
        "id": "frenzy",
        "ref": "dh2:talent:frenzy",
        "name": "Frenzy",
        "tier": 1,
        "aptitudes": [
          "Strength",
          "Offence"
        ],
        "prerequisites": [],
        "specialist": false,
        "_source": "src_dh2_core_p128",
        "_book_page": 127,
        "citation": {
          "book": "Core Rulebook",
          "page": 127,
          "source": "src_dh2_core_p128"
        }
      },
      {
        "id": "iron_jaw",
        "ref": "dh2:talent:iron_jaw",
        "name": "Iron Jaw",
        "tier": 1,
        "aptitudes": [
          "Toughness",
          "Defence"
        ],
        "prerequisites": [
          "Toughness 40"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p129",
        "_book_page": 128,
        "citation": {
          "book": "Core Rulebook",
          "page": 128,
          "source": "src_dh2_core_p129"
        }
      },
      {
        "id": "jaded",
        "ref": "dh2:talent:jaded",
        "name": "Jaded",
        "tier": 1,
        "aptitudes": [
          "Willpower",
          "Defence"
        ],
        "prerequisites": [
          "Willpower 40"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p129",
        "_book_page": 128,
        "citation": {
          "book": "Core Rulebook",
          "page": 128,
          "source": "src_dh2_core_p129"
        }
      },
      {
        "id": "keen_intuition",
        "ref": "dh2:talent:keen_intuition",
        "name": "Keen Intuition",
        "tier": 1,
        "aptitudes": [
          "Perception",
          "Social"
        ],
        "prerequisites": [
          "Intelligence 35"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p130",
        "_book_page": 129,
        "citation": {
          "book": "Core Rulebook",
          "page": 129,
          "source": "src_dh2_core_p130"
        }
      },
      {
        "id": "leap_up",
        "ref": "dh2:talent:leap_up",
        "name": "Leap Up",
        "tier": 1,
        "aptitudes": [
          "Agility",
          "General"
        ],
        "prerequisites": [
          "Agility 30"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p130",
        "_book_page": 129,
        "citation": {
          "book": "Core Rulebook",
          "page": 129,
          "source": "src_dh2_core_p130"
        }
      },
      {
        "id": "nowhere_to_hide",
        "ref": "dh2:talent:nowhere_to_hide",
        "name": "Nowhere to Hide",
        "tier": 1,
        "aptitudes": [
          "Perception",
          "Offence"
        ],
        "prerequisites": [
          "Perception 30"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p131",
        "_book_page": 130,
        "citation": {
          "book": "Core Rulebook",
          "page": 130,
          "source": "src_dh2_core_p131"
        }
      },
      {
        "id": "peer",
        "ref": "dh2:talent:peer",
        "name": "Peer",
        "tier": 1,
        "aptitudes": [
          "Fellowship",
          "Social"
        ],
        "prerequisites": [
          "Fellowship 30"
        ],
        "specialist": true,
        "_source": "src_dh2_core_p131",
        "_book_page": 130,
        "citation": {
          "book": "Core Rulebook",
          "page": 130,
          "source": "src_dh2_core_p131"
        }
      },
      {
        "id": "quick_draw",
        "ref": "dh2:talent:quick_draw",
        "name": "Quick Draw",
        "tier": 1,
        "aptitudes": [
          "Agility",
          "Finesse"
        ],
        "prerequisites": [],
        "specialist": false,
        "_source": "src_dh2_core_p132",
        "_book_page": 131,
        "citation": {
          "book": "Core Rulebook",
          "page": 131,
          "source": "src_dh2_core_p132"
        }
      },
      {
        "id": "rapid_reload",
        "ref": "dh2:talent:rapid_reload",
        "name": "Rapid Reload",
        "tier": 1,
        "aptitudes": [
          "Agility",
          "Fieldcraft"
        ],
        "prerequisites": [],
        "specialist": false,
        "_source": "src_dh2_core_p132",
        "_book_page": 131,
        "citation": {
          "book": "Core Rulebook",
          "page": 131,
          "source": "src_dh2_core_p132"
        }
      },
      {
        "id": "resistance",
        "ref": "dh2:talent:resistance",
        "name": "Resistance",
        "tier": 1,
        "aptitudes": [
          "Toughness",
          "Defence"
        ],
        "prerequisites": [],
        "specialist": true,
        "_source": "src_dh2_core_p132",
        "_book_page": 131,
        "citation": {
          "book": "Core Rulebook",
          "page": 131,
          "source": "src_dh2_core_p132"
        }
      },
      {
        "id": "sound_constitution",
        "ref": "dh2:talent:sound_constitution",
        "name": "Sound Constitution",
        "tier": 1,
        "aptitudes": [
          "Toughness",
          "General"
        ],
        "prerequisites": [],
        "specialist": false,
        "_source": "src_dh2_core_p132",
        "_book_page": 131,
        "citation": {
          "book": "Core Rulebook",
          "page": 131,
          "source": "src_dh2_core_p132"
        }
      },
      {
        "id": "takedown",
        "ref": "dh2:talent:takedown",
        "name": "Takedown",
        "tier": 1,
        "aptitudes": [
          "Weapon Skill",
          "Offence"
        ],
        "prerequisites": [],
        "specialist": false,
        "_source": "src_dh2_core_p133",
        "_book_page": 132,
        "citation": {
          "book": "Core Rulebook",
          "page": 132,
          "source": "src_dh2_core_p133"
        }
      },
      {
        "id": "technical_knock",
        "ref": "dh2:talent:technical_knock",
        "name": "Technical Knock",
        "tier": 1,
        "aptitudes": [
          "Intelligence",
          "Tech"
        ],
        "prerequisites": [
          "Intelligence 30"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p133",
        "_book_page": 132,
        "citation": {
          "book": "Core Rulebook",
          "page": 132,
          "source": "src_dh2_core_p133"
        }
      },
      {
        "id": "warp_sense",
        "ref": "dh2:talent:warp_sense",
        "name": "Warp Sense",
        "tier": 1,
        "aptitudes": [
          "Perception",
          "Psyker"
        ],
        "prerequisites": [
          "Perception 30",
          "Psy rating",
          "Psyniscience"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p134",
        "_book_page": 133,
        "citation": {
          "book": "Core Rulebook",
          "page": 133,
          "source": "src_dh2_core_p134"
        }
      },
      {
        "id": "weapon_tech",
        "ref": "dh2:talent:weapon_tech",
        "name": "Weapon-Tech",
        "tier": 1,
        "aptitudes": [
          "Intelligence",
          "Tech"
        ],
        "prerequisites": [
          "Intelligence 40",
          "Tech Use +10"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p134",
        "_book_page": 133,
        "citation": {
          "book": "Core Rulebook",
          "page": 133,
          "source": "src_dh2_core_p134"
        }
      },
      {
        "id": "weapon_training",
        "ref": "dh2:talent:weapon_training",
        "name": "Weapon Training",
        "tier": 1,
        "aptitudes": [
          "General",
          "Finesse"
        ],
        "prerequisites": [],
        "specialist": true,
        "_source": "src_dh2_core_p134",
        "_book_page": 133,
        "citation": {
          "book": "Core Rulebook",
          "page": 133,
          "source": "src_dh2_core_p134"
        }
      },
      {
        "id": "armour_monger",
        "ref": "dh2:talent:armour_monger",
        "name": "Armour-Monger",
        "tier": 2,
        "aptitudes": [
          "Intelligence",
          "Tech"
        ],
        "prerequisites": [
          "Intelligence 35",
          "Tech-Use",
          "Trade (Armourer)"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p124",
        "_book_page": 123,
        "citation": {
          "book": "Core Rulebook",
          "page": 123,
          "source": "src_dh2_core_p124"
        }
      },
      {
        "id": "battle_rage",
        "ref": "dh2:talent:battle_rage",
        "name": "Battle Rage",
        "tier": 2,
        "aptitudes": [
          "Strength",
          "Defence"
        ],
        "prerequisites": [
          "Frenzy"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p124",
        "_book_page": 123,
        "citation": {
          "book": "Core Rulebook",
          "page": 123,
          "source": "src_dh2_core_p124"
        }
      },
      {
        "id": "bulging_biceps",
        "ref": "dh2:talent:bulging_biceps",
        "name": "Bulging Biceps",
        "tier": 2,
        "aptitudes": [
          "Strength",
          "Offence"
        ],
        "prerequisites": [
          "Strength 45"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p124",
        "_book_page": 123,
        "citation": {
          "book": "Core Rulebook",
          "page": 123,
          "source": "src_dh2_core_p124"
        }
      },
      {
        "id": "combat_master",
        "ref": "dh2:talent:combat_master",
        "name": "Combat Master",
        "tier": 2,
        "aptitudes": [
          "Weapon Skill",
          "Defence"
        ],
        "prerequisites": [
          "Weapon Skill 30"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p125",
        "_book_page": 124,
        "citation": {
          "book": "Core Rulebook",
          "page": 124,
          "source": "src_dh2_core_p125"
        }
      },
      {
        "id": "constant_vigilance",
        "ref": "dh2:talent:constant_vigilance",
        "name": "Constant Vigilance",
        "tier": 2,
        "aptitudes": [
          "Perception",
          "Defence"
        ],
        "prerequisites": [
          "Awareness +10",
          "Intelligence 35 or Perception 35"
        ],
        "specialist": true,
        "_source": "src_dh2_core_p125",
        "_book_page": 124,
        "citation": {
          "book": "Core Rulebook",
          "page": 124,
          "source": "src_dh2_core_p125"
        }
      },
      {
        "id": "contact_network",
        "ref": "dh2:talent:contact_network",
        "name": "Contact Network",
        "tier": 2,
        "aptitudes": [
          "Fellowship",
          "Leadership"
        ],
        "prerequisites": [
          "Cover-Up",
          "Intelligence 35"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p125",
        "_book_page": 124,
        "citation": {
          "book": "Core Rulebook",
          "page": 124,
          "source": "src_dh2_core_p125"
        }
      },
      {
        "id": "coordinated_interrogation",
        "ref": "dh2:talent:coordinated_interrogation",
        "name": "Coordinated Interrogation",
        "tier": 2,
        "aptitudes": [
          "Intelligence",
          "Social"
        ],
        "prerequisites": [
          "Clues from the Crowds",
          "Strength 40 or Willpower 40",
          "Rank 1 (Known) in the Interrogation skill"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p125",
        "_book_page": 124,
        "citation": {
          "book": "Core Rulebook",
          "page": 124,
          "source": "src_dh2_core_p125"
        }
      },
      {
        "id": "counter_attack",
        "ref": "dh2:talent:counter_attack",
        "name": "Counter Attack",
        "tier": 2,
        "aptitudes": [
          "Weapon Skill",
          "Defence"
        ],
        "prerequisites": [
          "Weapon Skill 40"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p126",
        "_book_page": 125,
        "citation": {
          "book": "Core Rulebook",
          "page": 125,
          "source": "src_dh2_core_p126"
        }
      },
      {
        "id": "cover_up",
        "ref": "dh2:talent:cover_up",
        "name": "Cover-Up",
        "tier": 2,
        "aptitudes": [
          "Intelligence",
          "Knowledge"
        ],
        "prerequisites": [
          "Intelligence 35"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p126",
        "_book_page": 125,
        "citation": {
          "book": "Core Rulebook",
          "page": 125,
          "source": "src_dh2_core_p126"
        }
      },
      {
        "id": "deny_the_witch",
        "ref": "dh2:talent:deny_the_witch",
        "name": "Deny the Witch",
        "tier": 2,
        "aptitudes": [
          "Willpower",
          "Defence"
        ],
        "prerequisites": [
          "Willpower 35"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p126",
        "_book_page": 125,
        "citation": {
          "book": "Core Rulebook",
          "page": 125,
          "source": "src_dh2_core_p126"
        }
      },
      {
        "id": "devastating_assault",
        "ref": "dh2:talent:devastating_assault",
        "name": "Devastating Assault",
        "tier": 2,
        "aptitudes": [
          "Weapon Skill",
          "Offence"
        ],
        "prerequisites": [
          "Weapon Skill 35"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p126",
        "_book_page": 125,
        "citation": {
          "book": "Core Rulebook",
          "page": 125,
          "source": "src_dh2_core_p126"
        }
      },
      {
        "id": "double_tap",
        "ref": "dh2:talent:double_tap",
        "name": "Double Tap",
        "tier": 2,
        "aptitudes": [
          "Finesse",
          "Offence"
        ],
        "prerequisites": [
          "Two-Weapon Wielder"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p126",
        "_book_page": 125,
        "citation": {
          "book": "Core Rulebook",
          "page": 125,
          "source": "src_dh2_core_p126"
        }
      },
      {
        "id": "exotic_weapon_training",
        "ref": "dh2:talent:exotic_weapon_training",
        "name": "Exotic Weapon Training",
        "tier": 2,
        "aptitudes": [
          "Intelligence",
          "Finesse"
        ],
        "prerequisites": [],
        "specialist": true,
        "_source": "src_dh2_core_p128",
        "_book_page": 127,
        "citation": {
          "book": "Core Rulebook",
          "page": 127,
          "source": "src_dh2_core_p128"
        }
      },
      {
        "id": "face_in_a_crowd",
        "ref": "dh2:talent:face_in_a_crowd",
        "name": "Face in a Crowd",
        "tier": 2,
        "aptitudes": [
          "Fellowship",
          "Social"
        ],
        "prerequisites": [
          "Clues from the Crowds",
          "Fellowship 35"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p128",
        "_book_page": 127,
        "citation": {
          "book": "Core Rulebook",
          "page": 127,
          "source": "src_dh2_core_p128"
        }
      },
      {
        "id": "hard_target",
        "ref": "dh2:talent:hard_target",
        "name": "Hard Target",
        "tier": 2,
        "aptitudes": [
          "Agility",
          "Defence"
        ],
        "prerequisites": [
          "Agility 40"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p129",
        "_book_page": 128,
        "citation": {
          "book": "Core Rulebook",
          "page": 128,
          "source": "src_dh2_core_p129"
        }
      },
      {
        "id": "hardy",
        "ref": "dh2:talent:hardy",
        "name": "Hardy",
        "tier": 2,
        "aptitudes": [
          "Toughness",
          "Defence"
        ],
        "prerequisites": [
          "Toughness 40"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p129",
        "_book_page": 128,
        "citation": {
          "book": "Core Rulebook",
          "page": 128,
          "source": "src_dh2_core_p129"
        }
      },
      {
        "id": "hatred",
        "ref": "dh2:talent:hatred",
        "name": "Hatred",
        "tier": 2,
        "aptitudes": [
          "Weapon Skill",
          "Social"
        ],
        "prerequisites": [],
        "specialist": true,
        "_source": "src_dh2_core_p129",
        "_book_page": 128,
        "citation": {
          "book": "Core Rulebook",
          "page": 128,
          "source": "src_dh2_core_p129"
        }
      },
      {
        "id": "hip_shooting",
        "ref": "dh2:talent:hip_shooting",
        "name": "Hip Shooting",
        "tier": 2,
        "aptitudes": [
          "Ballistic Skill",
          "Finesse"
        ],
        "prerequisites": [
          "Agility 40",
          "Ballistic Skill 40"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p129",
        "_book_page": 128,
        "citation": {
          "book": "Core Rulebook",
          "page": 128,
          "source": "src_dh2_core_p129"
        }
      },
      {
        "id": "independent_targeting",
        "ref": "dh2:talent:independent_targeting",
        "name": "Independent Targeting",
        "tier": 2,
        "aptitudes": [
          "Ballistic Skill",
          "Finesse"
        ],
        "prerequisites": [
          "Ballistic Skill 40"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p129",
        "_book_page": 128,
        "citation": {
          "book": "Core Rulebook",
          "page": 128,
          "source": "src_dh2_core_p129"
        }
      },
      {
        "id": "inescapable_attack",
        "ref": "dh2:talent:inescapable_attack",
        "name": "Inescapable Attack",
        "tier": 2,
        "aptitudes": [
          "Ballistic Skill or Weapon Skill",
          "Finesse"
        ],
        "prerequisites": [
          "Ballistic Skill 40 or Weapon Skill 40",
          "Perception 35"
        ],
        "specialist": true,
        "_source": "src_dh2_core_p129",
        "_book_page": 128,
        "citation": {
          "book": "Core Rulebook",
          "page": 128,
          "source": "src_dh2_core_p129"
        }
      },
      {
        "id": "killing_strike",
        "ref": "dh2:talent:killing_strike",
        "name": "Killing Strike",
        "tier": 2,
        "aptitudes": [
          "Weapon Skill",
          "Offence"
        ],
        "prerequisites": [
          "Weapon Skill 50"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p130",
        "_book_page": 129,
        "citation": {
          "book": "Core Rulebook",
          "page": 129,
          "source": "src_dh2_core_p130"
        }
      },
      {
        "id": "luminen_shock",
        "ref": "dh2:talent:luminen_shock",
        "name": "Luminen Shock",
        "tier": 2,
        "aptitudes": [
          "Weapon Skill",
          "Tech"
        ],
        "prerequisites": [
          "Luminen Capacitors",
          "Mechanicus Implants"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p130",
        "_book_page": 129,
        "citation": {
          "book": "Core Rulebook",
          "page": 129,
          "source": "src_dh2_core_p130"
        }
      },
      {
        "id": "maglev_transcendence",
        "ref": "dh2:talent:maglev_transcendence",
        "name": "Maglev Transcendence",
        "tier": 2,
        "aptitudes": [
          "Intelligence",
          "Tech"
        ],
        "prerequisites": [
          "Maglev Coils",
          "Mechanicus Implants"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p130",
        "_book_page": 129,
        "citation": {
          "book": "Core Rulebook",
          "page": 129,
          "source": "src_dh2_core_p130"
        }
      },
      {
        "id": "marksman",
        "ref": "dh2:talent:marksman",
        "name": "Marksman",
        "tier": 2,
        "aptitudes": [
          "Ballistic Skill",
          "Finesse"
        ],
        "prerequisites": [
          "Ballistic Skill 35"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p131",
        "_book_page": 130,
        "citation": {
          "book": "Core Rulebook",
          "page": 130,
          "source": "src_dh2_core_p131"
        }
      },
      {
        "id": "mechadendrite_use",
        "ref": "dh2:talent:mechadendrite_use",
        "name": "Mechadendrite Use",
        "tier": 2,
        "aptitudes": [
          "Intelligence",
          "Tech"
        ],
        "prerequisites": [
          "Mechanicus Implants"
        ],
        "specialist": true,
        "_source": "src_dh2_core_p131",
        "_book_page": 130,
        "citation": {
          "book": "Core Rulebook",
          "page": 130,
          "source": "src_dh2_core_p131"
        }
      },
      {
        "id": "precision_killer",
        "ref": "dh2:talent:precision_killer",
        "name": "Precision Killer",
        "tier": 2,
        "aptitudes": [
          "Ballistic Skill or Weapon Skill",
          "Finesse"
        ],
        "prerequisites": [
          "Ballistic Skill 40 or Weapon Skill 40"
        ],
        "specialist": true,
        "_source": "src_dh2_core_p131",
        "_book_page": 130,
        "citation": {
          "book": "Core Rulebook",
          "page": 130,
          "source": "src_dh2_core_p131"
        }
      },
      {
        "id": "prosanguine",
        "ref": "dh2:talent:prosanguine",
        "name": "Prosanguine",
        "tier": 2,
        "aptitudes": [
          "Toughness",
          "Tech"
        ],
        "prerequisites": [
          "Autosanguine Implants",
          "Mechanicus Implants"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p132",
        "_book_page": 131,
        "citation": {
          "book": "Core Rulebook",
          "page": 131,
          "source": "src_dh2_core_p132"
        }
      },
      {
        "id": "strong_minded",
        "ref": "dh2:talent:strong_minded",
        "name": "Strong Minded",
        "tier": 2,
        "aptitudes": [
          "Willpower",
          "Defence"
        ],
        "prerequisites": [
          "Resistance (Psychic Powers)",
          "Willpower 30"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p132",
        "_book_page": 131,
        "citation": {
          "book": "Core Rulebook",
          "page": 131,
          "source": "src_dh2_core_p132"
        }
      },
      {
        "id": "swift_attack",
        "ref": "dh2:talent:swift_attack",
        "name": "Swift Attack",
        "tier": 2,
        "aptitudes": [
          "Weapon Skill",
          "Finesse"
        ],
        "prerequisites": [
          "Weapon Skill 30"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p132",
        "_book_page": 131,
        "citation": {
          "book": "Core Rulebook",
          "page": 131,
          "source": "src_dh2_core_p132"
        }
      },
      {
        "id": "two_weapon_wielder",
        "ref": "dh2:talent:two_weapon_wielder",
        "name": "Two-Weapon Wielder",
        "tier": 2,
        "aptitudes": [
          "Weapon Skill or Ballistic Skill",
          "Finesse"
        ],
        "prerequisites": [],
        "specialist": true,
        "_source": "src_dh2_core_p133",
        "_book_page": 132,
        "citation": {
          "book": "Core Rulebook",
          "page": 132,
          "source": "src_dh2_core_p133"
        }
      },
      {
        "id": "unarmed_specialist",
        "ref": "dh2:talent:unarmed_specialist",
        "name": "Unarmed Specialist",
        "tier": 2,
        "aptitudes": [
          "Strength",
          "Offence"
        ],
        "prerequisites": [
          "Agility 35",
          "Ambidextrous",
          "Weapon Skill 35"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p133",
        "_book_page": 132,
        "citation": {
          "book": "Core Rulebook",
          "page": 132,
          "source": "src_dh2_core_p133"
        }
      },
      {
        "id": "warp_conduit",
        "ref": "dh2:talent:warp_conduit",
        "name": "Warp Conduit",
        "tier": 2,
        "aptitudes": [
          "Willpower",
          "Psyker"
        ],
        "prerequisites": [
          "Psy rating",
          "Strong Minded",
          "Willpower 50"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p133",
        "_book_page": 132,
        "citation": {
          "book": "Core Rulebook",
          "page": 132,
          "source": "src_dh2_core_p133"
        }
      },
      {
        "id": "whirlwind_of_death",
        "ref": "dh2:talent:whirlwind_of_death",
        "name": "Whirlwind of Death",
        "tier": 2,
        "aptitudes": [
          "Weapon Skill",
          "Finesse"
        ],
        "prerequisites": [
          "Weapon Skill 40"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p134",
        "_book_page": 133,
        "citation": {
          "book": "Core Rulebook",
          "page": 133,
          "source": "src_dh2_core_p134"
        }
      },
      {
        "id": "adamantium_faith",
        "ref": "dh2:talent:adamantium_faith",
        "name": "Adamantium Faith",
        "tier": 3,
        "aptitudes": [
          "Willpower",
          "Defence"
        ],
        "prerequisites": [
          "Jaded",
          "Resistance (Fear)",
          "Willpower 45"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p124",
        "_book_page": 123,
        "citation": {
          "book": "Core Rulebook",
          "page": 123,
          "source": "src_dh2_core_p124"
        }
      },
      {
        "id": "assassin_strike",
        "ref": "dh2:talent:assassin_strike",
        "name": "Assassin Strike",
        "tier": 3,
        "aptitudes": [
          "Weapon Skill",
          "Fieldcraft"
        ],
        "prerequisites": [
          "Acrobatics",
          "Agility 40"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p124",
        "_book_page": 123,
        "citation": {
          "book": "Core Rulebook",
          "page": 123,
          "source": "src_dh2_core_p124"
        }
      },
      {
        "id": "bastion_of_iron_will",
        "ref": "dh2:talent:bastion_of_iron_will",
        "name": "Bastion of Iron Will",
        "tier": 3,
        "aptitudes": [
          "Willpower",
          "Psyker"
        ],
        "prerequisites": [
          "Psy rating",
          "Strong Minded",
          "Willpower 40"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p124",
        "_book_page": 123,
        "citation": {
          "book": "Core Rulebook",
          "page": 123,
          "source": "src_dh2_core_p124"
        }
      },
      {
        "id": "blademaster",
        "ref": "dh2:talent:blademaster",
        "name": "Blademaster",
        "tier": 3,
        "aptitudes": [
          "Weapon Skill",
          "Finesse"
        ],
        "prerequisites": [
          "Weapon Skill 30",
          "Weapon Training (any melee)"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p124",
        "_book_page": 123,
        "citation": {
          "book": "Core Rulebook",
          "page": 123,
          "source": "src_dh2_core_p124"
        }
      },
      {
        "id": "crushing_blow",
        "ref": "dh2:talent:crushing_blow",
        "name": "Crushing Blow",
        "tier": 3,
        "aptitudes": [
          "Weapon Skill",
          "Offence"
        ],
        "prerequisites": [
          "Weapon Skill 40"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p126",
        "_book_page": 125,
        "citation": {
          "book": "Core Rulebook",
          "page": 125,
          "source": "src_dh2_core_p126"
        }
      },
      {
        "id": "deathdealer",
        "ref": "dh2:talent:deathdealer",
        "name": "Deathdealer",
        "tier": 3,
        "aptitudes": [
          "Perception",
          "Finesse"
        ],
        "prerequisites": [
          "Ballistic Skill 45 or Weapon Skill 45"
        ],
        "specialist": true,
        "_source": "src_dh2_core_p126",
        "_book_page": 125,
        "citation": {
          "book": "Core Rulebook",
          "page": 125,
          "source": "src_dh2_core_p126"
        }
      },
      {
        "id": "delicate_interrogation",
        "ref": "dh2:talent:delicate_interrogation",
        "name": "Delicate Interrogation",
        "tier": 3,
        "aptitudes": [
          "Intelligence",
          "Finesse"
        ],
        "prerequisites": [
          "Coordinated Interrogation",
          "Fellowship 50"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p126",
        "_book_page": 125,
        "citation": {
          "book": "Core Rulebook",
          "page": 125,
          "source": "src_dh2_core_p126"
        }
      },
      {
        "id": "eye_of_vengeance",
        "ref": "dh2:talent:eye_of_vengeance",
        "name": "Eye of Vengeance",
        "tier": 3,
        "aptitudes": [
          "Ballistic Skill",
          "Offence"
        ],
        "prerequisites": [
          "Ballistic Skill 50"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p128",
        "_book_page": 127,
        "citation": {
          "book": "Core Rulebook",
          "page": 127,
          "source": "src_dh2_core_p128"
        }
      },
      {
        "id": "favoured_by_the_warp",
        "ref": "dh2:talent:favoured_by_the_warp",
        "name": "Favoured by the Warp",
        "tier": 3,
        "aptitudes": [
          "Willpower",
          "Psyker"
        ],
        "prerequisites": [
          "Willpower 35"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p128",
        "_book_page": 127,
        "citation": {
          "book": "Core Rulebook",
          "page": 127,
          "source": "src_dh2_core_p128"
        }
      },
      {
        "id": "flash_of_insight",
        "ref": "dh2:talent:flash_of_insight",
        "name": "Flash of Insight",
        "tier": 3,
        "aptitudes": [
          "Perception",
          "Knowledge"
        ],
        "prerequisites": [
          "Contact Network",
          "Coordinated Interrogation",
          "Intelligence 40"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p128",
        "_book_page": 127,
        "citation": {
          "book": "Core Rulebook",
          "page": 127,
          "source": "src_dh2_core_p128"
        }
      },
      {
        "id": "halo_of_command",
        "ref": "dh2:talent:halo_of_command",
        "name": "Halo of Command",
        "tier": 3,
        "aptitudes": [
          "Fellowship",
          "Leadership"
        ],
        "prerequisites": [
          "Fellowship 40",
          "Willpower 40"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p128",
        "_book_page": 127,
        "citation": {
          "book": "Core Rulebook",
          "page": 127,
          "source": "src_dh2_core_p128"
        }
      },
      {
        "id": "hammer_blow",
        "ref": "dh2:talent:hammer_blow",
        "name": "Hammer Blow",
        "tier": 3,
        "aptitudes": [
          "Strength",
          "Offence"
        ],
        "prerequisites": [
          "Crushing Blow"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p129",
        "_book_page": 128,
        "citation": {
          "book": "Core Rulebook",
          "page": 128,
          "source": "src_dh2_core_p129"
        }
      },
      {
        "id": "infused_knowledge",
        "ref": "dh2:talent:infused_knowledge",
        "name": "Infused Knowledge",
        "tier": 3,
        "aptitudes": [
          "Intelligence",
          "Knowledge"
        ],
        "prerequisites": [
          "Intelligence 40",
          "Lore (any one)"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p129",
        "_book_page": 128,
        "citation": {
          "book": "Core Rulebook",
          "page": 128,
          "source": "src_dh2_core_p129"
        }
      },
      {
        "id": "lightning_attack",
        "ref": "dh2:talent:lightning_attack",
        "name": "Lightning Attack",
        "tier": 3,
        "aptitudes": [
          "Weapon Skill",
          "Finesse"
        ],
        "prerequisites": [
          "Swift Attack"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p130",
        "_book_page": 129,
        "citation": {
          "book": "Core Rulebook",
          "page": 129,
          "source": "src_dh2_core_p130"
        }
      },
      {
        "id": "luminen_blast",
        "ref": "dh2:talent:luminen_blast",
        "name": "Luminen Blast",
        "tier": 3,
        "aptitudes": [
          "Ballistic Skill",
          "Tech"
        ],
        "prerequisites": [
          "Luminen Shock",
          "Luminen Capacitors",
          "Mechanicus Implants"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p130",
        "_book_page": 129,
        "citation": {
          "book": "Core Rulebook",
          "page": 129,
          "source": "src_dh2_core_p130"
        }
      },
      {
        "id": "mastery",
        "ref": "dh2:talent:mastery",
        "name": "Mastery",
        "tier": 3,
        "aptitudes": [
          "Intelligence",
          "Knowledge"
        ],
        "prerequisites": [
          "Rank 4 in selected skill"
        ],
        "specialist": true,
        "_source": "src_dh2_core_p131",
        "_book_page": 130,
        "citation": {
          "book": "Core Rulebook",
          "page": 130,
          "source": "src_dh2_core_p131"
        }
      },
      {
        "id": "mighty_shot",
        "ref": "dh2:talent:mighty_shot",
        "name": "Mighty Shot",
        "tier": 3,
        "aptitudes": [
          "Ballistic Skill",
          "Offence"
        ],
        "prerequisites": [
          "Ballistic Skill 40"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p131",
        "_book_page": 130,
        "citation": {
          "book": "Core Rulebook",
          "page": 130,
          "source": "src_dh2_core_p131"
        }
      },
      {
        "id": "never_die",
        "ref": "dh2:talent:never_die",
        "name": "Never Die",
        "tier": 3,
        "aptitudes": [
          "Toughness",
          "Defence"
        ],
        "prerequisites": [
          "Willpower 50",
          "Toughness 50"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p131",
        "_book_page": 130,
        "citation": {
          "book": "Core Rulebook",
          "page": 130,
          "source": "src_dh2_core_p131"
        }
      },
      {
        "id": "preternatural_speed",
        "ref": "dh2:talent:preternatural_speed",
        "name": "Preternatural Speed",
        "tier": 3,
        "aptitudes": [
          "Agility",
          "Offence"
        ],
        "prerequisites": [
          "Weapon Skill 40",
          "Agility 50"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p131",
        "_book_page": 130,
        "citation": {
          "book": "Core Rulebook",
          "page": 130,
          "source": "src_dh2_core_p131"
        }
      },
      {
        "id": "sprint",
        "ref": "dh2:talent:sprint",
        "name": "Sprint",
        "tier": 3,
        "aptitudes": [
          "Agility",
          "Fieldcraft"
        ],
        "prerequisites": [],
        "specialist": false,
        "_source": "src_dh2_core_p132",
        "_book_page": 131,
        "citation": {
          "book": "Core Rulebook",
          "page": 131,
          "source": "src_dh2_core_p132"
        }
      },
      {
        "id": "step_aside",
        "ref": "dh2:talent:step_aside",
        "name": "Step Aside",
        "tier": 3,
        "aptitudes": [
          "Agility",
          "Defence"
        ],
        "prerequisites": [
          "Agility 40",
          "Dodge or Parry"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p132",
        "_book_page": 131,
        "citation": {
          "book": "Core Rulebook",
          "page": 131,
          "source": "src_dh2_core_p132"
        }
      },
      {
        "id": "superior_chirurgeon",
        "ref": "dh2:talent:superior_chirurgeon",
        "name": "Superior Chirurgeon",
        "tier": 3,
        "aptitudes": [
          "Intelligence",
          "Fieldcraft"
        ],
        "prerequisites": [
          "Rank 2 in the Medicae skill"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p132",
        "_book_page": 131,
        "citation": {
          "book": "Core Rulebook",
          "page": 131,
          "source": "src_dh2_core_p132"
        }
      },
      {
        "id": "target_selection",
        "ref": "dh2:talent:target_selection",
        "name": "Target Selection",
        "tier": 3,
        "aptitudes": [
          "Ballistic Skill",
          "Finesse"
        ],
        "prerequisites": [
          "Ballistic Skill 50"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p133",
        "_book_page": 132,
        "citation": {
          "book": "Core Rulebook",
          "page": 132,
          "source": "src_dh2_core_p133"
        }
      },
      {
        "id": "thunder_charge",
        "ref": "dh2:talent:thunder_charge",
        "name": "Thunder Charge",
        "tier": 3,
        "aptitudes": [
          "Strength",
          "Offence"
        ],
        "prerequisites": [
          "Strength 50"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p133",
        "_book_page": 132,
        "citation": {
          "book": "Core Rulebook",
          "page": 132,
          "source": "src_dh2_core_p133"
        }
      },
      {
        "id": "true_grit",
        "ref": "dh2:talent:true_grit",
        "name": "True Grit",
        "tier": 3,
        "aptitudes": [
          "Toughness",
          "Defence"
        ],
        "prerequisites": [
          "Toughness 40"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p133",
        "_book_page": 132,
        "citation": {
          "book": "Core Rulebook",
          "page": 132,
          "source": "src_dh2_core_p133"
        }
      },
      {
        "id": "two_weapon_master",
        "ref": "dh2:talent:two_weapon_master",
        "name": "Two-Weapon Master",
        "tier": 3,
        "aptitudes": [
          "Finesse",
          "Offence"
        ],
        "prerequisites": [
          "Agility 45",
          "Ambidextrous",
          "Ballistic Skill 40 or Weapon Skill 40",
          "Two-Weapon Wielder (Melee, Ranged)"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p133",
        "_book_page": 132,
        "citation": {
          "book": "Core Rulebook",
          "page": 132,
          "source": "src_dh2_core_p133"
        }
      },
      {
        "id": "warp_lock",
        "ref": "dh2:talent:warp_lock",
        "name": "Warp Lock",
        "tier": 3,
        "aptitudes": [
          "Willpower",
          "Psyker"
        ],
        "prerequisites": [
          "Psy rating",
          "Strong Minded",
          "Willpower 50"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p134",
        "_book_page": 133,
        "citation": {
          "book": "Core Rulebook",
          "page": 133,
          "source": "src_dh2_core_p134"
        }
      },
      {
        "id": "blessed_martyrdom",
        "ref": "dh2:talent:blessed_martyrdom",
        "name": "Blessed Martyrdom",
        "tier": 2,
        "aptitudes": [
          "Leadership",
          "Willpower"
        ],
        "prerequisites": [
          "Ceaseless Crusader",
          "Shielding Faith"
        ],
        "specialist": false,
        "eliteAdvance": "sister_of_battle",
        "_source": "src_dh2_within_p39",
        "_book_page": 38,
        "citation": {
          "book": "Enemies Within",
          "page": 38,
          "source": "src_dh2_within_p39"
        }
      },
      {
        "id": "ceaseless_crusader",
        "ref": "dh2:talent:ceaseless_crusader",
        "name": "Ceaseless Crusader",
        "tier": 1,
        "aptitudes": [
          "Leadership",
          "Willpower"
        ],
        "prerequisites": [
          "Willpower 45"
        ],
        "specialist": false,
        "eliteAdvance": "sister_of_battle",
        "_source": "src_dh2_within_p39",
        "_book_page": 38,
        "citation": {
          "book": "Enemies Within",
          "page": 38,
          "source": "src_dh2_within_p39"
        }
      },
      {
        "id": "cleanse_with_fire",
        "ref": "dh2:talent:cleanse_with_fire",
        "name": "Cleanse with Fire",
        "tier": 2,
        "aptitudes": [
          "Willpower",
          "Offence"
        ],
        "prerequisites": [
          "Ballistic Skill 40"
        ],
        "specialist": false,
        "eliteAdvance": "sister_of_battle",
        "_source": "src_dh2_within_p39",
        "_book_page": 38,
        "citation": {
          "book": "Enemies Within",
          "page": 38,
          "source": "src_dh2_within_p39"
        }
      },
      {
        "id": "divine_vengeance",
        "ref": "dh2:talent:divine_vengeance",
        "name": "Divine Vengeance",
        "tier": 2,
        "aptitudes": [
          "Ballistic Skill",
          "Offence"
        ],
        "prerequisites": [
          "Cleanse with Fire",
          "Ballistic Skill 45"
        ],
        "specialist": false,
        "eliteAdvance": "sister_of_battle",
        "_source": "src_dh2_within_p39",
        "_book_page": 38,
        "citation": {
          "book": "Enemies Within",
          "page": 38,
          "source": "src_dh2_within_p39"
        }
      },
      {
        "id": "emperors_guidance",
        "ref": "dh2:talent:emperors_guidance",
        "name": "Emperor\u2019s Guidance",
        "tier": 2,
        "aptitudes": [
          "Willpower",
          "Offence"
        ],
        "prerequisites": [
          "Insanity 25",
          "Furious Zeal"
        ],
        "specialist": false,
        "eliteAdvance": "sister_of_battle",
        "_source": "src_dh2_within_p40",
        "_book_page": 39,
        "citation": {
          "book": "Enemies Within",
          "page": 39,
          "source": "src_dh2_within_p40"
        }
      },
      {
        "id": "furious_zeal",
        "ref": "dh2:talent:furious_zeal",
        "name": "Furious Zeal",
        "tier": 1,
        "aptitudes": [
          "Weapon Skill",
          "Offence"
        ],
        "prerequisites": [
          "Insanity 10",
          "Hatred (Any One)"
        ],
        "specialist": false,
        "eliteAdvance": "sister_of_battle",
        "_source": "src_dh2_within_p40",
        "_book_page": 39,
        "citation": {
          "book": "Enemies Within",
          "page": 39,
          "source": "src_dh2_within_p40"
        }
      },
      {
        "id": "spirit_of_the_martyr",
        "ref": "dh2:talent:spirit_of_the_martyr",
        "name": "Spirit of the Martyr",
        "tier": 2,
        "aptitudes": [
          "Willpower",
          "Defence"
        ],
        "prerequisites": [
          "Insanity 20",
          "Furious Zeal"
        ],
        "specialist": false,
        "eliteAdvance": "sister_of_battle",
        "_source": "src_dh2_within_p40",
        "_book_page": 39,
        "citation": {
          "book": "Enemies Within",
          "page": 39,
          "source": "src_dh2_within_p40"
        }
      },
      {
        "id": "shielding_faith",
        "ref": "dh2:talent:shielding_faith",
        "name": "Shielding Faith",
        "tier": 1,
        "aptitudes": [
          "Willpower",
          "Defence"
        ],
        "prerequisites": [
          "Deny the Witch"
        ],
        "specialist": false,
        "eliteAdvance": "sister_of_battle",
        "_source": "src_dh2_within_p40",
        "_book_page": 39,
        "citation": {
          "book": "Enemies Within",
          "page": 39,
          "source": "src_dh2_within_p40"
        }
      },
      {
        "id": "zealots_passion",
        "ref": "dh2:talent:zealots_passion",
        "name": "Zealot\u2019s Passion",
        "tier": 3,
        "aptitudes": [
          "Fellowship",
          "Offence"
        ],
        "prerequisites": [
          "Fellowship 35",
          "Spirit of the Martyr"
        ],
        "specialist": false,
        "eliteAdvance": "sister_of_battle",
        "_source": "src_dh2_within_p40",
        "_book_page": 39,
        "citation": {
          "book": "Enemies Within",
          "page": 39,
          "source": "src_dh2_within_p40"
        }
      },
      {
        "id": "bound_to_the_highest_power",
        "ref": "dh2:talent:bound_to_the_highest_power",
        "name": "Bound to the Highest Power",
        "tier": 3,
        "aptitudes": [
          "Willpower",
          "Defence"
        ],
        "prerequisites": [
          "Warp Lock"
        ],
        "specialist": false,
        "eliteAdvance": "astropath",
        "_source": "src_dh2_beyond_p36",
        "citation": {
          "book": "Enemies Beyond",
          "page": 36,
          "source": "src_dh2_beyond_p37"
        }
      },
      {
        "id": "supreme_telepath",
        "ref": "dh2:talent:supreme_telepath",
        "name": "Supreme Telepath",
        "tier": 3,
        "aptitudes": [
          "Fellowship"
        ],
        "prerequisites": [
          "Fellowship 40",
          "Willpower 50"
        ],
        "specialist": false,
        "eliteAdvance": "astropath",
        "_source": "src_dh2_beyond_p36",
        "citation": {
          "book": "Enemies Beyond",
          "page": 36,
          "source": "src_dh2_beyond_p37"
        }
      },
      {
        "id": "second_sight",
        "ref": "dh2:talent:second_sight",
        "name": "Second Sight",
        "tier": 2,
        "aptitudes": [
          "Perception",
          "Willpower"
        ],
        "prerequisites": [
          "Perception 35"
        ],
        "specialist": false,
        "eliteAdvance": "astropath",
        "_source": "src_dh2_beyond_p36",
        "citation": {
          "book": "Enemies Beyond",
          "page": 36,
          "source": "src_dh2_beyond_p37"
        }
      },
      {
        "id": "soul_ward",
        "ref": "dh2:talent:soul_ward",
        "name": "Soul Ward",
        "tier": 3,
        "aptitudes": [
          "Defence",
          "Willpower"
        ],
        "prerequisites": [
          "Strong Minded",
          "Willpower 50"
        ],
        "specialist": false,
        "eliteAdvance": "astropath",
        "_source": "src_dh2_beyond_p36",
        "citation": {
          "book": "Enemies Beyond",
          "page": 36,
          "source": "src_dh2_beyond_p37"
        }
      },
      {
        "id": "warp_awareness",
        "ref": "dh2:talent:warp_awareness",
        "name": "Warp Awareness",
        "tier": 2,
        "aptitudes": [
          "Perception",
          "Psyker"
        ],
        "prerequisites": [
          "Warp Sense"
        ],
        "specialist": false,
        "eliteAdvance": "astropath",
        "_source": "src_dh2_beyond_p36",
        "citation": {
          "book": "Enemies Beyond",
          "page": 37,
          "source": "src_dh2_beyond_p38"
        }
      },
      {
        "id": "complete_control",
        "ref": "dh2:talent:complete_control",
        "name": "Complete Control",
        "tier": 2,
        "aptitudes": [
          "Intelligence",
          "Social"
        ],
        "prerequisites": [
          "Perception 45"
        ],
        "specialist": false,
        "eliteAdvance": "inquisitor",
        "_source": "src_dh2_core_p89",
        "_book_page": 88,
        "citation": {
          "book": "Core Rulebook",
          "page": 88,
          "source": "src_dh2_core_p89"
        }
      },
      {
        "id": "fated",
        "ref": "dh2:talent:fated",
        "name": "Fated",
        "tier": 3,
        "aptitudes": [
          "Knowledge",
          "Willpower"
        ],
        "prerequisites": [
          "Inspired Intuition",
          "Shield of Contempt",
          "Strength through Conviction"
        ],
        "specialist": false,
        "eliteAdvance": "inquisitor",
        "_source": "src_dh2_core_p89",
        "_book_page": 88,
        "citation": {
          "book": "Core Rulebook",
          "page": 88,
          "source": "src_dh2_core_p89"
        }
      },
      {
        "id": "inspired_intuition",
        "ref": "dh2:talent:inspired_intuition",
        "name": "Inspired Intuition",
        "tier": 2,
        "aptitudes": [
          "Perception",
          "Social"
        ],
        "prerequisites": [
          "Intelligence 50"
        ],
        "specialist": false,
        "eliteAdvance": "inquisitor",
        "_source": "src_dh2_core_p89",
        "_book_page": 88,
        "citation": {
          "book": "Core Rulebook",
          "page": 88,
          "source": "src_dh2_core_p89"
        }
      },
      {
        "id": "jack_of_all_trades",
        "ref": "dh2:talent:jack_of_all_trades",
        "name": "Jack of all Trades",
        "tier": 2,
        "aptitudes": [
          "Knowledge"
        ],
        "prerequisites": [
          "Intelligence 45"
        ],
        "specialist": false,
        "eliteAdvance": "inquisitor",
        "_source": "src_dh2_core_p90",
        "_book_page": 89,
        "citation": {
          "book": "Core Rulebook",
          "page": 89,
          "source": "src_dh2_core_p90"
        }
      },
      {
        "id": "master_of_all_trades",
        "ref": "dh2:talent:master_of_all_trades",
        "name": "Master of all Trades",
        "tier": 3,
        "aptitudes": [
          "Knowledge"
        ],
        "prerequisites": [
          "Intelligence 55",
          "Jack of all Trades"
        ],
        "specialist": false,
        "eliteAdvance": "inquisitor",
        "_source": "src_dh2_core_p90",
        "_book_page": 89,
        "citation": {
          "book": "Core Rulebook",
          "page": 89,
          "source": "src_dh2_core_p90"
        }
      },
      {
        "id": "shared_destiny",
        "ref": "dh2:talent:shared_destiny",
        "name": "Shared Destiny",
        "tier": 1,
        "aptitudes": [
          "Fellowship",
          "Leadership"
        ],
        "prerequisites": [
          "Willpower 40"
        ],
        "specialist": false,
        "eliteAdvance": "inquisitor",
        "_source": "src_dh2_core_p90",
        "_book_page": 89,
        "citation": {
          "book": "Core Rulebook",
          "page": 89,
          "source": "src_dh2_core_p90"
        }
      },
      {
        "id": "shield_of_contempt",
        "ref": "dh2:talent:shield_of_contempt",
        "name": "Shield of Contempt",
        "tier": 2,
        "aptitudes": [
          "Defence",
          "Toughness"
        ],
        "prerequisites": [
          "Willpower 50"
        ],
        "specialist": false,
        "eliteAdvance": "inquisitor",
        "_source": "src_dh2_core_p90",
        "_book_page": 89,
        "citation": {
          "book": "Core Rulebook",
          "page": 89,
          "source": "src_dh2_core_p90"
        }
      },
      {
        "id": "strength_through_conviction",
        "ref": "dh2:talent:strength_through_conviction",
        "name": "Strength through Conviction",
        "tier": 2,
        "aptitudes": [
          "Defence",
          "Willpower"
        ],
        "prerequisites": [
          "Willpower 50"
        ],
        "specialist": false,
        "eliteAdvance": "inquisitor",
        "_source": "src_dh2_core_p90",
        "_book_page": 89,
        "citation": {
          "book": "Core Rulebook",
          "page": 89,
          "source": "src_dh2_core_p90"
        }
      },
      {
        "id": "will_of_the_inquisitor",
        "ref": "dh2:talent:will_of_the_inquisitor",
        "name": "Will of the Inquisitor",
        "tier": 3,
        "aptitudes": [
          "Knowledge",
          "Willpower"
        ],
        "prerequisites": [
          "Fated",
          "Intelligence 50",
          "Perception 50",
          "Willpower 55"
        ],
        "specialist": false,
        "eliteAdvance": "inquisitor",
        "_source": "src_dh2_core_p90",
        "_book_page": 89,
        "citation": {
          "book": "Core Rulebook",
          "page": 89,
          "source": "src_dh2_core_p90"
        }
      },
      {
        "id": "bane_of_the_daemon",
        "ref": "dh2:talent:bane_of_the_daemon",
        "name": "Bane of the Daemon",
        "tier": 2,
        "aptitudes": [
          "Defence",
          "Willpower"
        ],
        "prerequisites": [
          "Willpower 40"
        ],
        "specialist": false,
        "eliteAdvance": "untouchable",
        "_source": "src_dh2_core_p93",
        "_book_page": 92,
        "citation": {
          "book": "Core Rulebook",
          "page": 92,
          "source": "src_dh2_core_p93"
        }
      },
      {
        "id": "daemonic_anathema",
        "ref": "dh2:talent:daemonic_anathema",
        "name": "Daemonic Anathema",
        "tier": 3,
        "aptitudes": [
          "Willpower"
        ],
        "prerequisites": [
          "Warp Anathema",
          "Willpower 55"
        ],
        "specialist": false,
        "eliteAdvance": "untouchable",
        "_source": "src_dh2_core_p93",
        "_book_page": 92,
        "citation": {
          "book": "Core Rulebook",
          "page": 92,
          "source": "src_dh2_core_p93"
        }
      },
      {
        "id": "null_field",
        "ref": "dh2:talent:null_field",
        "name": "Null Field",
        "tier": 3,
        "aptitudes": [
          "Willpower"
        ],
        "prerequisites": [
          "Psychic Null",
          "Willpower 50"
        ],
        "specialist": false,
        "eliteAdvance": "untouchable",
        "_source": "src_dh2_core_p93",
        "_book_page": 92,
        "citation": {
          "book": "Core Rulebook",
          "page": 92,
          "source": "src_dh2_core_p93"
        }
      },
      {
        "id": "psychic_null",
        "ref": "dh2:talent:psychic_null",
        "name": "Psychic Null",
        "tier": 2,
        "aptitudes": [
          "Defence",
          "Willpower"
        ],
        "prerequisites": [
          "Willpower 40"
        ],
        "specialist": false,
        "eliteAdvance": "untouchable",
        "_source": "src_dh2_core_p93",
        "_book_page": 92,
        "citation": {
          "book": "Core Rulebook",
          "page": 92,
          "source": "src_dh2_core_p93"
        }
      },
      {
        "id": "soulless_aura",
        "ref": "dh2:talent:soulless_aura",
        "name": "Soulless Aura",
        "tier": 1,
        "aptitudes": [
          "Finesse",
          "Willpower"
        ],
        "prerequisites": [
          "Willpower 30"
        ],
        "specialist": false,
        "eliteAdvance": "untouchable",
        "_source": "src_dh2_core_p93",
        "_book_page": 92,
        "citation": {
          "book": "Core Rulebook",
          "page": 92,
          "source": "src_dh2_core_p93"
        }
      },
      {
        "id": "warp_anathema",
        "ref": "dh2:talent:warp_anathema",
        "name": "Warp Anathema",
        "tier": 3,
        "aptitudes": [
          "Intelligence",
          "Willpower"
        ],
        "prerequisites": [
          "Warp Disruption",
          "Willpower 55"
        ],
        "specialist": false,
        "eliteAdvance": "untouchable",
        "_source": "src_dh2_core_p93",
        "_book_page": 92,
        "citation": {
          "book": "Core Rulebook",
          "page": 92,
          "source": "src_dh2_core_p93"
        }
      },
      {
        "id": "warp_bane",
        "ref": "dh2:talent:warp_bane",
        "name": "Warp Bane",
        "tier": 3,
        "aptitudes": [
          "Willpower"
        ],
        "prerequisites": [
          "Warp Disruption",
          "Willpower 55"
        ],
        "specialist": false,
        "eliteAdvance": "untouchable",
        "_source": "src_dh2_core_p93",
        "_book_page": 92,
        "citation": {
          "book": "Core Rulebook",
          "page": 92,
          "source": "src_dh2_core_p93"
        }
      },
      {
        "id": "warp_disruption",
        "ref": "dh2:talent:warp_disruption",
        "name": "Warp Disruption",
        "tier": 2,
        "aptitudes": [
          "Perception",
          "Willpower"
        ],
        "prerequisites": [
          "Willpower 45"
        ],
        "specialist": false,
        "eliteAdvance": "untouchable",
        "_source": "src_dh2_core_p93",
        "_book_page": 92,
        "citation": {
          "book": "Core Rulebook",
          "page": 92,
          "source": "src_dh2_core_p93"
        }
      }
    ],
    "traits": [
      {
        "id": "amorphous",
        "ref": "dh2:trait:amorphous",
        "name": "Amorphous",
        "rated": false,
        "_source": "src_dh2_core_p135",
        "_book_page": 134,
        "citation": {
          "book": "Core Rulebook",
          "page": 134,
          "source": "src_dh2_core_p135"
        }
      },
      {
        "id": "amphibious",
        "ref": "dh2:trait:amphibious",
        "name": "Amphibious",
        "rated": false,
        "_source": "src_dh2_core_p135",
        "_book_page": 134,
        "citation": {
          "book": "Core Rulebook",
          "page": 134,
          "source": "src_dh2_core_p135"
        }
      },
      {
        "id": "auto_stabilised",
        "ref": "dh2:trait:auto_stabilised",
        "name": "Auto-stabilised",
        "rated": false,
        "_source": "src_dh2_core_p135",
        "_book_page": 134,
        "citation": {
          "book": "Core Rulebook",
          "page": 134,
          "source": "src_dh2_core_p135"
        }
      },
      {
        "id": "baneful_presence",
        "ref": "dh2:trait:baneful_presence",
        "name": "Baneful Presence (X)",
        "rated": true,
        "_source": "src_dh2_core_p135",
        "_book_page": 134,
        "citation": {
          "book": "Core Rulebook",
          "page": 134,
          "source": "src_dh2_core_p135"
        }
      },
      {
        "id": "bestial",
        "ref": "dh2:trait:bestial",
        "name": "Bestial",
        "rated": false,
        "_source": "src_dh2_core_p135",
        "_book_page": 134,
        "citation": {
          "book": "Core Rulebook",
          "page": 134,
          "source": "src_dh2_core_p135"
        }
      },
      {
        "id": "blind",
        "ref": "dh2:trait:blind",
        "name": "Blind",
        "rated": false,
        "_source": "src_dh2_core_p135",
        "_book_page": 134,
        "citation": {
          "book": "Core Rulebook",
          "page": 134,
          "source": "src_dh2_core_p135"
        }
      },
      {
        "id": "brutal_charge",
        "ref": "dh2:trait:brutal_charge",
        "name": "Brutal Charge",
        "rated": true,
        "_source": "src_dh2_core_p135",
        "_book_page": 134,
        "citation": {
          "book": "Core Rulebook",
          "page": 134,
          "source": "src_dh2_core_p135"
        }
      },
      {
        "id": "burrower",
        "ref": "dh2:trait:burrower",
        "name": "Burrower (X)",
        "rated": true,
        "_source": "src_dh2_core_p135",
        "_book_page": 134,
        "citation": {
          "book": "Core Rulebook",
          "page": 134,
          "source": "src_dh2_core_p135"
        }
      },
      {
        "id": "crawler",
        "ref": "dh2:trait:crawler",
        "name": "Crawler",
        "rated": false,
        "_source": "src_dh2_core_p135",
        "_book_page": 134,
        "citation": {
          "book": "Core Rulebook",
          "page": 134,
          "source": "src_dh2_core_p135"
        }
      },
      {
        "id": "daemonic",
        "ref": "dh2:trait:daemonic",
        "name": "Daemonic (X)",
        "rated": true,
        "_source": "src_dh2_core_p136",
        "_book_page": 135,
        "citation": {
          "book": "Core Rulebook",
          "page": 135,
          "source": "src_dh2_core_p136"
        }
      },
      {
        "id": "dark_sight",
        "ref": "dh2:trait:dark_sight",
        "name": "Dark-sight",
        "rated": false,
        "_source": "src_dh2_core_p136",
        "_book_page": 135,
        "citation": {
          "book": "Core Rulebook",
          "page": 135,
          "source": "src_dh2_core_p136"
        }
      },
      {
        "id": "deadly_natural_weapons",
        "ref": "dh2:trait:deadly_natural_weapons",
        "name": "Deadly Natural Weapons",
        "rated": false,
        "_source": "src_dh2_core_p136",
        "_book_page": 135,
        "citation": {
          "book": "Core Rulebook",
          "page": 135,
          "source": "src_dh2_core_p136"
        }
      },
      {
        "id": "fear",
        "ref": "dh2:trait:fear",
        "name": "Fear (X)",
        "rated": true,
        "_source": "src_dh2_core_p137",
        "_book_page": 136,
        "citation": {
          "book": "Core Rulebook",
          "page": 136,
          "source": "src_dh2_core_p137"
        }
      },
      {
        "id": "flyer",
        "ref": "dh2:trait:flyer",
        "name": "Flyer (X)",
        "rated": true,
        "_source": "src_dh2_core_p137",
        "_book_page": 136,
        "citation": {
          "book": "Core Rulebook",
          "page": 136,
          "source": "src_dh2_core_p137"
        }
      },
      {
        "id": "from_beyond",
        "ref": "dh2:trait:from_beyond",
        "name": "From Beyond",
        "rated": false,
        "_source": "src_dh2_core_p137",
        "_book_page": 136,
        "citation": {
          "book": "Core Rulebook",
          "page": 136,
          "source": "src_dh2_core_p137"
        }
      },
      {
        "id": "hoverer",
        "ref": "dh2:trait:hoverer",
        "name": "Hoverer (X)",
        "rated": true,
        "_source": "src_dh2_core_p137",
        "_book_page": 136,
        "citation": {
          "book": "Core Rulebook",
          "page": 136,
          "source": "src_dh2_core_p137"
        }
      },
      {
        "id": "incorporeal",
        "ref": "dh2:trait:incorporeal",
        "name": "Incorporeal",
        "rated": false,
        "_source": "src_dh2_core_p137",
        "_book_page": 136,
        "citation": {
          "book": "Core Rulebook",
          "page": 136,
          "source": "src_dh2_core_p137"
        }
      },
      {
        "id": "machine",
        "ref": "dh2:trait:machine",
        "name": "Machine (X)",
        "rated": true,
        "_source": "src_dh2_core_p137",
        "_book_page": 136,
        "citation": {
          "book": "Core Rulebook",
          "page": 136,
          "source": "src_dh2_core_p137"
        }
      },
      {
        "id": "mechanicus_implants",
        "ref": "dh2:trait:mechanicus_implants",
        "name": "Mechanicus Implants",
        "rated": false,
        "_source": "src_dh2_core_p138",
        "_book_page": 137,
        "citation": {
          "book": "Core Rulebook",
          "page": 137,
          "source": "src_dh2_core_p138"
        }
      },
      {
        "id": "mind_lock",
        "ref": "dh2:trait:mind_lock",
        "name": "Mind Lock",
        "rated": false,
        "_source": "src_dh2_core_p138",
        "_book_page": 137,
        "citation": {
          "book": "Core Rulebook",
          "page": 137,
          "source": "src_dh2_core_p138"
        }
      },
      {
        "id": "multiple_arms",
        "ref": "dh2:trait:multiple_arms",
        "name": "Multiple Arms (X)",
        "rated": true,
        "_source": "src_dh2_core_p138",
        "_book_page": 137,
        "citation": {
          "book": "Core Rulebook",
          "page": 137,
          "source": "src_dh2_core_p138"
        }
      },
      {
        "id": "natural_armour",
        "ref": "dh2:trait:natural_armour",
        "name": "Natural Armour (X)",
        "rated": true,
        "_source": "src_dh2_core_p138",
        "_book_page": 137,
        "citation": {
          "book": "Core Rulebook",
          "page": 137,
          "source": "src_dh2_core_p138"
        }
      },
      {
        "id": "natural_weapons",
        "ref": "dh2:trait:natural_weapons",
        "name": "Natural Weapons",
        "rated": false,
        "_source": "src_dh2_core_p138",
        "_book_page": 137,
        "citation": {
          "book": "Core Rulebook",
          "page": 137,
          "source": "src_dh2_core_p138"
        }
      },
      {
        "id": "phase",
        "ref": "dh2:trait:phase",
        "name": "Phase",
        "rated": false,
        "_source": "src_dh2_core_p138",
        "_book_page": 137,
        "citation": {
          "book": "Core Rulebook",
          "page": 137,
          "source": "src_dh2_core_p138"
        }
      },
      {
        "id": "psyker",
        "ref": "dh2:trait:psyker",
        "name": "Psyker (X)",
        "rated": false,
        "_source": "src_dh2_core_p138",
        "_book_page": 137,
        "citation": {
          "book": "Core Rulebook",
          "page": 137,
          "source": "src_dh2_core_p138"
        }
      },
      {
        "id": "quadruped",
        "ref": "dh2:trait:quadruped",
        "name": "Quadruped",
        "rated": false,
        "_source": "src_dh2_core_p138",
        "_book_page": 137,
        "citation": {
          "book": "Core Rulebook",
          "page": 137,
          "source": "src_dh2_core_p138"
        }
      },
      {
        "id": "regeneration",
        "ref": "dh2:trait:regeneration",
        "name": "Regeneration (X)",
        "rated": true,
        "_source": "src_dh2_core_p139",
        "_book_page": 138,
        "citation": {
          "book": "Core Rulebook",
          "page": 138,
          "source": "src_dh2_core_p139"
        }
      },
      {
        "id": "sanctioned",
        "ref": "dh2:trait:sanctioned",
        "name": "Sanctioned",
        "rated": false,
        "_source": "src_dh2_core_p139",
        "_book_page": 138,
        "citation": {
          "book": "Core Rulebook",
          "page": 138,
          "source": "src_dh2_core_p139"
        }
      },
      {
        "id": "size",
        "ref": "dh2:trait:size",
        "name": "Size (X)",
        "rated": true,
        "_source": "src_dh2_core_p139",
        "_book_page": 138,
        "citation": {
          "book": "Core Rulebook",
          "page": 138,
          "source": "src_dh2_core_p139"
        }
      },
      {
        "id": "sonar_sense",
        "ref": "dh2:trait:sonar_sense",
        "name": "Sonar Sense",
        "rated": false,
        "_source": "src_dh2_core_p139",
        "_book_page": 138,
        "citation": {
          "book": "Core Rulebook",
          "page": 138,
          "source": "src_dh2_core_p139"
        }
      },
      {
        "id": "soul_bound",
        "ref": "dh2:trait:soul_bound",
        "name": "Soul Bound",
        "rated": false,
        "_source": "src_dh2_core_p139",
        "_book_page": 138,
        "citation": {
          "book": "Core Rulebook",
          "page": 138,
          "source": "src_dh2_core_p139"
        }
      },
      {
        "id": "stampede",
        "ref": "dh2:trait:stampede",
        "name": "Stampede",
        "rated": false,
        "_source": "src_dh2_core_p139",
        "_book_page": 138,
        "citation": {
          "book": "Core Rulebook",
          "page": 138,
          "source": "src_dh2_core_p139"
        }
      },
      {
        "id": "stuff_of_nightmares",
        "ref": "dh2:trait:stuff_of_nightmares",
        "name": "Stuff of Nightmares",
        "rated": false,
        "_source": "src_dh2_core_p139",
        "_book_page": 138,
        "citation": {
          "book": "Core Rulebook",
          "page": 138,
          "source": "src_dh2_core_p139"
        }
      },
      {
        "id": "sturdy",
        "ref": "dh2:trait:sturdy",
        "name": "Sturdy",
        "rated": false,
        "_source": "src_dh2_core_p140",
        "_book_page": 139,
        "citation": {
          "book": "Core Rulebook",
          "page": 139,
          "source": "src_dh2_core_p140"
        }
      },
      {
        "id": "touched_by_the_fates",
        "ref": "dh2:trait:touched_by_the_fates",
        "name": "Touched by the Fates (X)",
        "rated": true,
        "_source": "src_dh2_core_p140",
        "_book_page": 139,
        "citation": {
          "book": "Core Rulebook",
          "page": 139,
          "source": "src_dh2_core_p140"
        }
      },
      {
        "id": "toxic",
        "ref": "dh2:trait:toxic",
        "name": "Toxic (X)",
        "rated": true,
        "_source": "src_dh2_core_p140",
        "_book_page": 139,
        "citation": {
          "book": "Core Rulebook",
          "page": 139,
          "source": "src_dh2_core_p140"
        }
      },
      {
        "id": "undying",
        "ref": "dh2:trait:undying",
        "name": "Undying",
        "rated": false,
        "_source": "src_dh2_core_p140",
        "_book_page": 139,
        "citation": {
          "book": "Core Rulebook",
          "page": 139,
          "source": "src_dh2_core_p140"
        }
      },
      {
        "id": "unnatural_characteristic",
        "ref": "dh2:trait:unnatural_characteristic",
        "name": "Unnatural [Characteristic] (X)",
        "rated": true,
        "_source": "src_dh2_core_p140",
        "_book_page": 139,
        "citation": {
          "book": "Core Rulebook",
          "page": 139,
          "source": "src_dh2_core_p140"
        }
      },
      {
        "id": "unnatural_senses",
        "ref": "dh2:trait:unnatural_senses",
        "name": "Unnatural Senses (X)",
        "rated": true,
        "_source": "src_dh2_core_p140",
        "_book_page": 139,
        "citation": {
          "book": "Core Rulebook",
          "page": 139,
          "source": "src_dh2_core_p140"
        }
      },
      {
        "id": "warp_instability",
        "ref": "dh2:trait:warp_instability",
        "name": "Warp Instability",
        "rated": false,
        "_source": "src_dh2_core_p140",
        "_book_page": 139,
        "citation": {
          "book": "Core Rulebook",
          "page": 139,
          "source": "src_dh2_core_p140"
        }
      },
      {
        "id": "warp_weapons",
        "ref": "dh2:trait:warp_weapons",
        "name": "Warp Weapons",
        "rated": false,
        "_source": "src_dh2_core_p140",
        "_book_page": 139,
        "citation": {
          "book": "Core Rulebook",
          "page": 139,
          "source": "src_dh2_core_p140"
        }
      }
    ],
    "skills": [
      {
        "id": "acrobatics",
        "ref": "dh2:skill:acrobatics",
        "name": "Acrobatics",
        "characteristic": "Ag",
        "aptitudes": [
          "Agility",
          "General"
        ],
        "specialist": false,
        "alternateCharacteristics": [
          "Strength"
        ],
        "_source": "src_dh2_core_p99",
        "_book_page": 98,
        "citation": {
          "book": "Core Rulebook",
          "page": 98,
          "source": "src_dh2_core_p99"
        }
      },
      {
        "id": "athletics",
        "ref": "dh2:skill:athletics",
        "name": "Athletics",
        "characteristic": "S",
        "aptitudes": [
          "Strength",
          "General"
        ],
        "specialist": false,
        "alternateCharacteristics": [
          "Toughness"
        ],
        "_source": "src_dh2_core_p100",
        "_book_page": 99,
        "citation": {
          "book": "Core Rulebook",
          "page": 99,
          "source": "src_dh2_core_p100"
        }
      },
      {
        "id": "awareness",
        "ref": "dh2:skill:awareness",
        "name": "Awareness",
        "characteristic": "Per",
        "aptitudes": [
          "Perception",
          "Fieldcraft"
        ],
        "specialist": false,
        "alternateCharacteristics": [
          "Fellowship",
          "Intelligence"
        ],
        "_source": "src_dh2_core_p101",
        "_book_page": 100,
        "citation": {
          "book": "Core Rulebook",
          "page": 100,
          "source": "src_dh2_core_p101"
        }
      },
      {
        "id": "charm",
        "ref": "dh2:skill:charm",
        "name": "Charm",
        "characteristic": "Fel",
        "aptitudes": [
          "Fellowship",
          "Social"
        ],
        "specialist": false,
        "alternateCharacteristics": [
          "Influence"
        ],
        "_source": "src_dh2_core_p101",
        "_book_page": 100,
        "citation": {
          "book": "Core Rulebook",
          "page": 100,
          "source": "src_dh2_core_p101"
        }
      },
      {
        "id": "command",
        "ref": "dh2:skill:command",
        "name": "Command",
        "characteristic": "Fel",
        "aptitudes": [
          "Fellowship",
          "Leadership"
        ],
        "specialist": false,
        "alternateCharacteristics": [
          "Intelligence",
          "Strength",
          "Willpower"
        ],
        "_source": "src_dh2_core_p102",
        "_book_page": 101,
        "citation": {
          "book": "Core Rulebook",
          "page": 101,
          "source": "src_dh2_core_p102"
        }
      },
      {
        "id": "commerce",
        "ref": "dh2:skill:commerce",
        "name": "Commerce",
        "characteristic": "Int",
        "aptitudes": [
          "Intelligence",
          "Knowledge"
        ],
        "specialist": false,
        "alternateCharacteristics": [
          "Fellowship"
        ],
        "_source": "src_dh2_core_p103",
        "_book_page": 102,
        "citation": {
          "book": "Core Rulebook",
          "page": 102,
          "source": "src_dh2_core_p103"
        }
      },
      {
        "id": "common_lore",
        "ref": "dh2:skill:common_lore",
        "name": "Common Lore",
        "characteristic": "Int",
        "aptitudes": [
          "Intelligence",
          "General"
        ],
        "specialist": true,
        "alternateCharacteristics": [
          "Fellowship"
        ],
        "_source": "src_dh2_core_p103",
        "_book_page": 102,
        "citation": {
          "book": "Core Rulebook",
          "page": 102,
          "source": "src_dh2_core_p103"
        }
      },
      {
        "id": "deceive",
        "ref": "dh2:skill:deceive",
        "name": "Deceive",
        "characteristic": "Fel",
        "aptitudes": [
          "Fellowship",
          "Social"
        ],
        "specialist": false,
        "alternateCharacteristics": [
          "Intelligence",
          "Tech-Use"
        ],
        "_source": "src_dh2_core_p104",
        "_book_page": 103,
        "citation": {
          "book": "Core Rulebook",
          "page": 103,
          "source": "src_dh2_core_p104"
        }
      },
      {
        "id": "dodge",
        "ref": "dh2:skill:dodge",
        "name": "Dodge",
        "characteristic": "Ag",
        "aptitudes": [
          "Agility",
          "Defence"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p105",
        "_book_page": 104,
        "citation": {
          "book": "Core Rulebook",
          "page": 104,
          "source": "src_dh2_core_p105"
        }
      },
      {
        "id": "forbidden_lore",
        "ref": "dh2:skill:forbidden_lore",
        "name": "Forbidden Lore",
        "characteristic": "Int",
        "aptitudes": [
          "Intelligence",
          "Knowledge"
        ],
        "specialist": true,
        "alternateCharacteristics": [
          "Fellowship"
        ],
        "_source": "src_dh2_core_p105",
        "_book_page": 104,
        "citation": {
          "book": "Core Rulebook",
          "page": 104,
          "source": "src_dh2_core_p105"
        }
      },
      {
        "id": "inquiry",
        "ref": "dh2:skill:inquiry",
        "name": "Inquiry",
        "characteristic": "Fel",
        "aptitudes": [
          "Fellowship",
          "Social"
        ],
        "specialist": false,
        "alternateCharacteristics": [
          "Intelligence",
          "Perception"
        ],
        "_source": "src_dh2_core_p106",
        "_book_page": 105,
        "citation": {
          "book": "Core Rulebook",
          "page": 105,
          "source": "src_dh2_core_p106"
        }
      },
      {
        "id": "interrogation",
        "ref": "dh2:skill:interrogation",
        "name": "Interrogation",
        "characteristic": "WP",
        "aptitudes": [
          "Willpower",
          "Social"
        ],
        "specialist": false,
        "alternateCharacteristics": [
          "Fellowship"
        ],
        "_source": "src_dh2_core_p106",
        "_book_page": 105,
        "citation": {
          "book": "Core Rulebook",
          "page": 105,
          "source": "src_dh2_core_p106"
        }
      },
      {
        "id": "intimidate",
        "ref": "dh2:skill:intimidate",
        "name": "Intimidate",
        "characteristic": "S",
        "aptitudes": [
          "Strength",
          "Social"
        ],
        "specialist": false,
        "alternateCharacteristics": [
          "Willpower"
        ],
        "_source": "src_dh2_core_p107",
        "_book_page": 106,
        "citation": {
          "book": "Core Rulebook",
          "page": 106,
          "source": "src_dh2_core_p107"
        }
      },
      {
        "id": "linguistics",
        "ref": "dh2:skill:linguistics",
        "name": "Linguistics",
        "characteristic": "Int",
        "aptitudes": [
          "Intelligence",
          "General"
        ],
        "specialist": true,
        "alternateCharacteristics": [
          "Fellowship"
        ],
        "_source": "src_dh2_core_p107",
        "_book_page": 106,
        "citation": {
          "book": "Core Rulebook",
          "page": 106,
          "source": "src_dh2_core_p107"
        }
      },
      {
        "id": "logic",
        "ref": "dh2:skill:logic",
        "name": "Logic",
        "characteristic": "Int",
        "aptitudes": [
          "Intelligence",
          "Knowledge"
        ],
        "specialist": false,
        "alternateCharacteristics": [
          "Agility"
        ],
        "_source": "src_dh2_core_p108",
        "_book_page": 107,
        "citation": {
          "book": "Core Rulebook",
          "page": 107,
          "source": "src_dh2_core_p108"
        }
      },
      {
        "id": "medicae",
        "ref": "dh2:skill:medicae",
        "name": "Medicae",
        "characteristic": "Int",
        "aptitudes": [
          "Intelligence",
          "Fieldcraft"
        ],
        "specialist": false,
        "alternateCharacteristics": [
          "Agility",
          "Perception"
        ],
        "_source": "src_dh2_core_p109",
        "_book_page": 108,
        "citation": {
          "book": "Core Rulebook",
          "page": 108,
          "source": "src_dh2_core_p109"
        }
      },
      {
        "id": "navigate",
        "ref": "dh2:skill:navigate",
        "name": "Navigate",
        "characteristic": "Int",
        "aptitudes": [
          "Intelligence",
          "Fieldcraft"
        ],
        "specialist": true,
        "alternateCharacteristics": [
          "Perception"
        ],
        "_source": "src_dh2_core_p111",
        "_book_page": 110,
        "citation": {
          "book": "Core Rulebook",
          "page": 110,
          "source": "src_dh2_core_p111"
        }
      },
      {
        "id": "operate",
        "ref": "dh2:skill:operate",
        "name": "Operate",
        "characteristic": "Ag",
        "aptitudes": [
          "Agility",
          "Fieldcraft"
        ],
        "specialist": true,
        "alternateCharacteristics": [
          "Intelligence"
        ],
        "_source": "src_dh2_core_p111",
        "_book_page": 110,
        "citation": {
          "book": "Core Rulebook",
          "page": 110,
          "source": "src_dh2_core_p111"
        }
      },
      {
        "id": "parry",
        "ref": "dh2:skill:parry",
        "name": "Parry",
        "characteristic": "WS",
        "aptitudes": [
          "Weapon Skill",
          "Defence"
        ],
        "specialist": false,
        "_source": "src_dh2_core_p113",
        "_book_page": 112,
        "citation": {
          "book": "Core Rulebook",
          "page": 112,
          "source": "src_dh2_core_p113"
        }
      },
      {
        "id": "psyniscience",
        "ref": "dh2:skill:psyniscience",
        "name": "Psyniscience",
        "characteristic": "Per",
        "aptitudes": [
          "Perception",
          "Psyker"
        ],
        "specialist": false,
        "alternateCharacteristics": [
          "Willpower"
        ],
        "_source": "src_dh2_core_p113",
        "_book_page": 112,
        "citation": {
          "book": "Core Rulebook",
          "page": 112,
          "source": "src_dh2_core_p113"
        }
      },
      {
        "id": "scholastic_lore",
        "ref": "dh2:skill:scholastic_lore",
        "name": "Scholastic Lore",
        "characteristic": "Int",
        "aptitudes": [
          "Intelligence",
          "Knowledge"
        ],
        "specialist": true,
        "alternateCharacteristics": [
          "Fellowship"
        ],
        "_source": "src_dh2_core_p114",
        "_book_page": 113,
        "citation": {
          "book": "Core Rulebook",
          "page": 113,
          "source": "src_dh2_core_p114"
        }
      },
      {
        "id": "scrutiny",
        "ref": "dh2:skill:scrutiny",
        "name": "Scrutiny",
        "characteristic": "Per",
        "aptitudes": [
          "Perception",
          "General"
        ],
        "specialist": false,
        "alternateCharacteristics": [
          "Fellowship"
        ],
        "_source": "src_dh2_core_p115",
        "_book_page": 114,
        "citation": {
          "book": "Core Rulebook",
          "page": 114,
          "source": "src_dh2_core_p115"
        }
      },
      {
        "id": "security",
        "ref": "dh2:skill:security",
        "name": "Security",
        "characteristic": "Int",
        "aptitudes": [
          "Intelligence",
          "Tech"
        ],
        "specialist": false,
        "alternateCharacteristics": [
          "Agility"
        ],
        "_source": "src_dh2_core_p116",
        "_book_page": 115,
        "citation": {
          "book": "Core Rulebook",
          "page": 115,
          "source": "src_dh2_core_p116"
        }
      },
      {
        "id": "sleight_of_hand",
        "ref": "dh2:skill:sleight_of_hand",
        "name": "Sleight of Hand",
        "characteristic": "Ag",
        "aptitudes": [
          "Agility",
          "Knowledge"
        ],
        "specialist": false,
        "alternateCharacteristics": [
          "Intelligence"
        ],
        "_source": "src_dh2_core_p116",
        "_book_page": 115,
        "citation": {
          "book": "Core Rulebook",
          "page": 115,
          "source": "src_dh2_core_p116"
        }
      },
      {
        "id": "stealth",
        "ref": "dh2:skill:stealth",
        "name": "Stealth",
        "characteristic": "Ag",
        "aptitudes": [
          "Agility",
          "Fieldcraft"
        ],
        "specialist": false,
        "alternateCharacteristics": [
          "Perception"
        ],
        "_source": "src_dh2_core_p116",
        "_book_page": 115,
        "citation": {
          "book": "Core Rulebook",
          "page": 115,
          "source": "src_dh2_core_p116"
        }
      },
      {
        "id": "survival",
        "ref": "dh2:skill:survival",
        "name": "Survival",
        "characteristic": "Per",
        "aptitudes": [
          "Perception",
          "Fieldcraft"
        ],
        "specialist": false,
        "alternateCharacteristics": [
          "Agility",
          "Intelligence"
        ],
        "_source": "src_dh2_core_p117",
        "_book_page": 116,
        "citation": {
          "book": "Core Rulebook",
          "page": 116,
          "source": "src_dh2_core_p117"
        }
      },
      {
        "id": "tech_use",
        "ref": "dh2:skill:tech_use",
        "name": "Tech-Use",
        "characteristic": "Int",
        "aptitudes": [
          "Intelligence",
          "Tech"
        ],
        "specialist": false,
        "alternateCharacteristics": [
          "Agility"
        ],
        "_source": "src_dh2_core_p118",
        "_book_page": 117,
        "citation": {
          "book": "Core Rulebook",
          "page": 117,
          "source": "src_dh2_core_p118"
        }
      },
      {
        "id": "trade",
        "ref": "dh2:skill:trade",
        "name": "Trade",
        "characteristic": "Int",
        "aptitudes": [
          "Intelligence",
          "General"
        ],
        "specialist": true,
        "alternateCharacteristics": [
          "Agility",
          "Fellowship"
        ],
        "_source": "src_dh2_core_p119",
        "_book_page": 118,
        "citation": {
          "book": "Core Rulebook",
          "page": 118,
          "source": "src_dh2_core_p119"
        }
      }
    ],
    "eliteAdvances": [
      {
        "id": "psyker",
        "ref": "dh2:elite_advance:psyker",
        "name": "Psyker",
        "xpCost": 300,
        "prerequisites": [
          "Willpower 40",
          "No Untouchable elite advance"
        ],
        "instantChanges": [
          "Gains the Psyker trait",
          "Gains the Psyker aptitude",
          "Gains a psy rating of 1",
          "Can no longer gain the Untouchable elite advance for any reason.",
          "Further instant change: see Core Rulebook p.90"
        ],
        "_source": "src_dh2_core_p91",
        "_book_page": 90,
        "citation": {
          "book": "Core Rulebook",
          "page": 90,
          "source": "src_dh2_core_p91"
        }
      },
      {
        "id": "sister_of_battle",
        "ref": "dh2:elite_advance:sister_of_battle",
        "name": "Sister of Battle",
        "xpCost": 750,
        "prerequisites": [
          "Influence 50",
          "Willpower 40",
          "Adepta Sororitas Background"
        ],
        "instantChanges": [
          "Gain Peer (Adepta Sororitas) talent",
          "Gain Weapon Training (Bolt) talent",
          "Gain Scholastic Lore (Tactica Imperialis) skill",
          "Gain Willpower aptitude"
        ],
        "equipmentGrant": [
          "Adepta Sororitas power armour",
          "Godwyn-De\u2019az bolt pistol or flamer"
        ],
        "unlockedTalentsSection": "supplement_within_sob_elite_advance",
        "_source": "src_dh2_within_p39",
        "_book_page": 38,
        "citation": {
          "book": "Enemies Within",
          "page": 38,
          "source": "src_dh2_within_p39"
        }
      },
      {
        "id": "astropath",
        "ref": "dh2:elite_advance:astropath",
        "name": "Astropath",
        "xpCost": 300,
        "prerequisites": [
          "Psyker elite advance",
          "Adeptus Astra Telepathica background"
        ],
        "instantChanges": [
          "Gain Soul Bound trait (permanently loses sight; no side-effect choice)",
          "Gain Unnatural Senses (X) trait where X = Willpower characteristic"
        ],
        "unlockedTalentsSection": "supplement_beyond_astropath_elite_advance",
        "_source": "src_dh2_beyond_p36",
        "citation": {
          "book": "Enemies Beyond",
          "page": null,
          "source": "src_dh2_beyond_p36"
        }
      },
      {
        "id": "untouchable",
        "ref": "dh2:elite_advance:untouchable",
        "name": "Untouchable",
        "xpCost": 300,
        "prerequisites": [
          "No Psyker elite advance"
        ],
        "instantChanges": [
          "Can no longer gain the Psyker trait for any reason.",
          "Gains the Resistance (Psychic Powers) talent",
          "Further instant change: see Core Rulebook p.91",
          "Further instant change: see Core Rulebook p.91",
          "Further instant change: see Core Rulebook p.91"
        ],
        "unlockedTalentsSection": "core_elite_advance_talents",
        "_source": "src_dh2_core_p92",
        "_book_page": 91,
        "citation": {
          "book": "Core Rulebook",
          "page": 91,
          "source": "src_dh2_core_p92"
        }
      },
      {
        "id": "inquisitor",
        "ref": "dh2:elite_advance:inquisitor",
        "name": "Inquisitor",
        "xpCost": 1e3,
        "prerequisites": [
          "Influence 75"
        ],
        "instantChanges": [
          "Gains the Peer (Inquisition) talent",
          "Gains the Forbidden Lore (Pick One) skill",
          "Gains the Leadership aptitude"
        ],
        "unlockedTalentsSection": "core_elite_advance_talents",
        "_source": "src_dh2_core_p89",
        "_book_page": 88,
        "citation": {
          "book": "Core Rulebook",
          "page": 88,
          "source": "src_dh2_core_p89"
        }
      }
    ],
    "divinations": [
      {
        "range": [
          1,
          1
        ],
        "ref": "dh2:divination:1",
        "_source": "src_dh2_core_p85",
        "_book_page": 84,
        "citation": {
          "book": "Core Rulebook",
          "page": 84,
          "source": "src_dh2_core_p85"
        }
      },
      {
        "range": [
          2,
          5
        ],
        "ref": "dh2:divination:2",
        "_source": "src_dh2_core_p85",
        "_book_page": 84,
        "citation": {
          "book": "Core Rulebook",
          "page": 84,
          "source": "src_dh2_core_p85"
        }
      },
      {
        "range": [
          6,
          9
        ],
        "ref": "dh2:divination:6",
        "_source": "src_dh2_core_p85",
        "_book_page": 84,
        "citation": {
          "book": "Core Rulebook",
          "page": 84,
          "source": "src_dh2_core_p85"
        }
      },
      {
        "range": [
          10,
          13
        ],
        "ref": "dh2:divination:10",
        "_source": "src_dh2_core_p85",
        "_book_page": 84,
        "citation": {
          "book": "Core Rulebook",
          "page": 84,
          "source": "src_dh2_core_p85"
        }
      },
      {
        "range": [
          14,
          17
        ],
        "ref": "dh2:divination:14",
        "_source": "src_dh2_core_p85",
        "_book_page": 84,
        "citation": {
          "book": "Core Rulebook",
          "page": 84,
          "source": "src_dh2_core_p85"
        }
      },
      {
        "range": [
          18,
          21
        ],
        "ref": "dh2:divination:18",
        "_source": "src_dh2_core_p85",
        "_book_page": 84,
        "citation": {
          "book": "Core Rulebook",
          "page": 84,
          "source": "src_dh2_core_p85"
        }
      },
      {
        "range": [
          22,
          25
        ],
        "ref": "dh2:divination:22",
        "_source": "src_dh2_core_p85",
        "_book_page": 84,
        "citation": {
          "book": "Core Rulebook",
          "page": 84,
          "source": "src_dh2_core_p85"
        }
      },
      {
        "range": [
          26,
          29
        ],
        "ref": "dh2:divination:26",
        "_source": "src_dh2_core_p85",
        "_book_page": 84,
        "citation": {
          "book": "Core Rulebook",
          "page": 84,
          "source": "src_dh2_core_p85"
        }
      },
      {
        "range": [
          30,
          33
        ],
        "ref": "dh2:divination:30",
        "_source": "src_dh2_core_p85",
        "_book_page": 84,
        "citation": {
          "book": "Core Rulebook",
          "page": 84,
          "source": "src_dh2_core_p85"
        }
      },
      {
        "range": [
          34,
          38
        ],
        "ref": "dh2:divination:34",
        "_source": "src_dh2_core_p85",
        "_book_page": 84,
        "citation": {
          "book": "Core Rulebook",
          "page": 84,
          "source": "src_dh2_core_p85"
        }
      },
      {
        "range": [
          39,
          43
        ],
        "ref": "dh2:divination:39",
        "_source": "src_dh2_core_p85",
        "_book_page": 84,
        "citation": {
          "book": "Core Rulebook",
          "page": 84,
          "source": "src_dh2_core_p85"
        }
      },
      {
        "range": [
          44,
          49
        ],
        "ref": "dh2:divination:44",
        "_source": "src_dh2_core_p85",
        "_book_page": 84,
        "citation": {
          "book": "Core Rulebook",
          "page": 84,
          "source": "src_dh2_core_p85"
        }
      },
      {
        "range": [
          50,
          54
        ],
        "ref": "dh2:divination:50",
        "_source": "src_dh2_core_p86",
        "_book_page": 85,
        "citation": {
          "book": "Core Rulebook",
          "page": 85,
          "source": "src_dh2_core_p86"
        }
      },
      {
        "range": [
          55,
          59
        ],
        "ref": "dh2:divination:55",
        "_source": "src_dh2_core_p86",
        "_book_page": 85,
        "citation": {
          "book": "Core Rulebook",
          "page": 85,
          "source": "src_dh2_core_p86"
        }
      },
      {
        "range": [
          60,
          63
        ],
        "ref": "dh2:divination:60",
        "_source": "src_dh2_core_p86",
        "_book_page": 85,
        "citation": {
          "book": "Core Rulebook",
          "page": 85,
          "source": "src_dh2_core_p86"
        }
      },
      {
        "range": [
          64,
          67
        ],
        "ref": "dh2:divination:64",
        "_source": "src_dh2_core_p86",
        "_book_page": 85,
        "citation": {
          "book": "Core Rulebook",
          "page": 85,
          "source": "src_dh2_core_p86"
        }
      },
      {
        "range": [
          68,
          71
        ],
        "ref": "dh2:divination:68",
        "_source": "src_dh2_core_p86",
        "_book_page": 85,
        "citation": {
          "book": "Core Rulebook",
          "page": 85,
          "source": "src_dh2_core_p86"
        }
      },
      {
        "range": [
          72,
          75
        ],
        "ref": "dh2:divination:72",
        "_source": "src_dh2_core_p86",
        "_book_page": 85,
        "citation": {
          "book": "Core Rulebook",
          "page": 85,
          "source": "src_dh2_core_p86"
        }
      },
      {
        "range": [
          76,
          79
        ],
        "ref": "dh2:divination:76",
        "_source": "src_dh2_core_p86",
        "_book_page": 85,
        "citation": {
          "book": "Core Rulebook",
          "page": 85,
          "source": "src_dh2_core_p86"
        }
      },
      {
        "range": [
          80,
          83
        ],
        "ref": "dh2:divination:80",
        "_source": "src_dh2_core_p86",
        "_book_page": 85,
        "citation": {
          "book": "Core Rulebook",
          "page": 85,
          "source": "src_dh2_core_p86"
        }
      },
      {
        "range": [
          84,
          87
        ],
        "ref": "dh2:divination:84",
        "_source": "src_dh2_core_p86",
        "_book_page": 85,
        "citation": {
          "book": "Core Rulebook",
          "page": 85,
          "source": "src_dh2_core_p86"
        }
      },
      {
        "range": [
          88,
          91
        ],
        "ref": "dh2:divination:88",
        "_source": "src_dh2_core_p86",
        "_book_page": 85,
        "citation": {
          "book": "Core Rulebook",
          "page": 85,
          "source": "src_dh2_core_p86"
        }
      },
      {
        "range": [
          92,
          95
        ],
        "ref": "dh2:divination:92",
        "_source": "src_dh2_core_p86",
        "_book_page": 85,
        "citation": {
          "book": "Core Rulebook",
          "page": 85,
          "source": "src_dh2_core_p86"
        }
      },
      {
        "range": [
          96,
          99
        ],
        "ref": "dh2:divination:96",
        "_source": "src_dh2_core_p86",
        "_book_page": 85,
        "citation": {
          "book": "Core Rulebook",
          "page": 85,
          "source": "src_dh2_core_p86"
        }
      },
      {
        "range": [
          100,
          100
        ],
        "ref": "dh2:divination:100",
        "_source": "src_dh2_core_p86",
        "_book_page": 85,
        "citation": {
          "book": "Core Rulebook",
          "page": 85,
          "source": "src_dh2_core_p86"
        }
      }
    ]
  };

  // .build/prose.browser.mjs
  var UNAVAILABLE = Object.freeze({ available: false, count: 0, prose: Object.freeze({}) });
  async function loadProseOverlay() {
    return UNAVAILABLE;
  }

  // api/lib/character-schema.mjs
  var CHARACTER_SCHEMA_VERSION = 4;
  var LEDGER_KINDS = ["characteristic", "skill", "talent", "psychic_power", "psy_rating", "elite_advance", "other"];
  function normalizeAptitudeSource(a) {
    if (!a || typeof a !== "object" || typeof a.source !== "string") return a;
    const s = a.source.trim();
    const canon = /^home\s*world$/i.test(s) ? "homeworld" : /^(bg|background)$/i.test(s) ? "background" : /^role$/i.test(s) ? "role" : /^elite([\s_-]?advance)?s?$/i.test(s) ? "elite_advance" : null;
    return canon ? { ...a, source: canon } : a;
  }
  var REF_PATTERN = /^[a-z0-9_]+:[a-z0-9_]+:[a-z0-9_]+$/;
  var PACK_REFS = (() => {
    const refs = /* @__PURE__ */ new Set();
    (function walk(v) {
      if (Array.isArray(v)) {
        v.forEach(walk);
        return;
      }
      if (v && typeof v === "object") {
        if (typeof v.ref === "string") refs.add(v.ref);
        Object.values(v).forEach(walk);
      }
    })(CHARGEN_PACK);
    return refs;
  })();
  var CHARACTERISTIC_KEYS = ["ws", "bs", "s", "t", "ag", "int", "per", "wp", "fel"];
  var UNNATURAL_KEYS = ["ws", "bs", "s", "t", "ag"];
  var ARMOUR_KEYS = ["head", "body", "leftArm", "rightArm", "leftLeg", "rightLeg"];
  var DAMAGE_TYPES = ["Impact", "Energy", "Explosive", "Rending"];
  var WEAPON_CLASSES = ["melee", "pistol", "basic", "heavy", "thrown"];
  var CRAFTSMANSHIP = ["Poor", "Common", "Good", "Best"];
  var PSYKER_CLASSES2 = ["none", "bound", "unbound", "daemonic"];
  var AMPUTATION_KEYS = ["leftArm", "rightArm", "leftHand", "rightHand", "leftLeg", "rightLeg", "leftFoot", "rightFoot", "leftEye", "rightEye"];
  var SKILL_DEFS = {
    "Acrobatics": { characteristic: "ag" },
    "Athletics": { characteristic: "s" },
    "Awareness": { characteristic: "per" },
    "Charm": { characteristic: "fel" },
    "Command": { characteristic: "fel" },
    "Commerce": { characteristic: "int" },
    "Common Lore": { characteristic: "int", specialist: true },
    "Deceive": { characteristic: "fel" },
    "Dodge": { characteristic: "ag" },
    "Forbidden Lore": { characteristic: "int", specialist: true },
    "Inquiry": { characteristic: "fel" },
    "Interrogation": { characteristic: "wp" },
    "Intimidate": { characteristic: "s" },
    "Linguistics": { characteristic: "int", specialist: true },
    "Logic": { characteristic: "int" },
    "Medicae": { characteristic: "int" },
    "Navigate": { characteristic: "int", specialist: true },
    "Operate": { characteristic: "ag", specialist: true },
    "Parry": { characteristic: "ws" },
    "Psyniscience": { characteristic: "per" },
    "Scholastic Lore": { characteristic: "int", specialist: true },
    "Scrutiny": { characteristic: "per" },
    "Security": { characteristic: "int" },
    "Sleight of Hand": { characteristic: "ag" },
    "Stealth": { characteristic: "ag" },
    "Survival": { characteristic: "per" },
    "Tech-Use": { characteristic: "int" },
    "Trade": { characteristic: "int", specialist: true }
  };
  var canonicalSkillName = (name) => {
    const k = normName(name).replace(/s$/, "");
    for (const key of Object.keys(SKILL_DEFS)) if (normName(key).replace(/s$/, "") === k) return key;
    return null;
  };
  var isModifier = (m) => m && typeof m === "object" && Number.isInteger(m.value) && (m.source === void 0 || typeof m.source === "string") && (m.note === void 0 || typeof m.note === "string");
  var modifierTotal = (mods) => (mods ?? []).reduce((a, m) => a + (Number(m?.value) || 0), 0);
  var CHARACTER_FIELDS = [
    { path: "schemaVersion", type: "int", required: true, summary: `Document schema version (current: ${CHARACTER_SCHEMA_VERSION}). Migrations keep old documents loadable.` },
    { path: "kind", type: '"dh2.character"', required: true, summary: "Document discriminator." },
    { path: "name", type: "string", required: true, summary: "Character name." },
    { path: "system", type: "string", required: false, summary: 'Rule system id (default "dh2").' },
    { path: "characteristics.<ws|bs|s|t|ag|int|per|wp|fel>", type: "{ base, advances, modifiers[] }", required: true, summary: "The nine DH2 characteristics. total = base + 5\xD7advances + \u03A3modifiers (derived \u2014 use characteristicTotal). v1 flat ints migrate automatically." },
    { path: "characteristics.<k>.modifiers[]", type: "{ value, source?, note? }", required: false, summary: 'Manual modifiers BY SOURCE \u2014 e.g. { value: 5, source: "Custom Grip" }.' },
    { path: "unnatural.<ws|bs|s|t|ag>", type: "int \u2265 0", required: false, summary: "Unnatural Characteristic values (p.139): +X to the bonus, \u2308X/2\u2309 bonus DoS on successful tests." },
    { path: "skills.<Name>", type: "{ advances 0\u20134, characteristic?, modifiers[], specialities? }", required: false, summary: `A DH2 skill (canonical names: ${Object.keys(SKILL_DEFS).join(", ")}). Target derived RAW: untrained = \xBD characteristic; advances 1\u20134 \u2192 +0/+10/+20/+30 (use skillTarget).` },
    { path: "skills.<Name>.specialities.<X>", type: "{ advances 0\u20134, modifiers[] }", required: false, summary: "Specialist-skill entries \u2014 Scholastic Lore (Occult), Operate (Surface), \u2026 Only valid on specialist skills." },
    { path: "skills.<Name>.modifiers[]", type: "{ value, source?, note? }", required: false, summary: 'Skill modifiers BY SOURCE \u2014 e.g. { value: 20, source: "Good Bionic Eyes" } on Tech-Use.' },
    { path: "xp", type: "{ total, spent?, ledger[] }", required: false, summary: "Experience: earned total (starting grant included), spent (defaults to the ledger sum), and the per-purchase ledger." },
    { path: "xp.ledger[]", type: "{ name, cost, kind?, ref?, rank?, matches?, source?, date? }", required: false, summary: 'One purchase \u2014 "Mighty Shot", 600. Typed fields (builder addendum) make it a cost-audited advancement record; untyped legacy entries stay valid.' },
    { path: "xp.ledger[].kind", type: LEDGER_KINDS.join(" | "), required: false, summary: "What kind of advance was bought (unknown kinds warn, for forward compatibility)." },
    { path: "xp.ledger[].ref", type: "string", required: false, summary: "What was bought: a corpus ref (dh2:<type>:<snake_id>), a characteristic key (ws\u2026fel), or a skill name (+speciality)." },
    { path: "xp.ledger[].rank", type: "int \u2265 1", required: false, summary: "Advance rank purchased (characteristic 1\u20135 Simple\u2192Expert, skill 1\u20134; psy rating = the new rating)." },
    { path: "xp.ledger[].matches", type: "int 0\u20132", required: false, summary: "Aptitude matches at purchase time \u2014 the cost audit trail." },
    { path: "aptitudes[]", type: "string | { name, source? }", required: false, summary: "Aptitudes with their origin (source \u2208 homeworld|background|role|elite_advance|extra; legacy casings normalize at migration)." },
    { path: "origin", type: "{ homeworld?, background?, role?, eliteAdvances[] }", required: false, summary: "Character-creation origin. Members are { name, ref? } or null; bare strings normalize to { name } at migration. \u21C4 Foundry bio.homeWorld/background/role/elite." },
    { path: "origin.eliteAdvances[]", type: "{ name, ref?, cost? }", required: false, summary: "Elite advances taken (Psyker, Untouchable, \u2026) with their XP cost." },
    { path: "influence", type: "int \u2265 0", required: false, summary: "Influence (the DH2 social resource-characteristic). \u21C4 Foundry characteristics.influence.base." },
    { path: "weaponTrainings[]", type: "string[]", required: false, summary: 'Weapon Training groups held ("Bolt", "Las", \u2026) \u2014 mapped to Weapon Training (X) talent Items in Foundry.' },
    { path: "cybernetics[]", type: "string | { name, location?, notes?, ref?, dsl? }", required: false, summary: "Installed cybernetics (\u21C4 Foundry cybernetic Items)." },
    { path: "extensions", type: "{ <namespace>: any }", required: false, summary: "Opaque campaign extensions (Dramatic Moments, builder wizard state under extensions.builder, \u2026). Preserved verbatim, never validated." },
    { path: "player", type: "string", required: false, summary: "Player attribution \u2014 PRIVACY-GUARDED: validation warns unless { allowPlayer: true }; omitted by default (pipeline decision D9)." },
    { path: "pools.profitFactor", type: "(reserved)", required: false, summary: "Reserved for Rogue Trader \u2014 not populated by any current adapter." },
    { path: "<talents|traits|psychicPowers>[].ref", type: 'string "dh2:<type>:<snake_id>"', required: false, summary: "Corpus ref \u2014 resolves mechanically to compendium UUIDs (deterministic slug ids; no name-matching)." },
    { path: "<talents|traits|psychicPowers>[].dsl", type: "string (DSL source)", required: false, summary: "Entry-granted rules in the DSL (custom talents/traits/powers) \u2014 compiled into the customRules layer at roll time; portable between the Pages UI and Foundry." },
    { path: "<talents|traits|psychicPowers|cybernetics>[].description", type: "string", required: false, summary: "Author-owned prose for a CUSTOM entry (ST-4) \u2014 travels in the doc like dsl. Canon entries resolve text by ref; the validator warns when both are present (drift guard)." },
    { path: "<talents|traits|psychicPowers|weapons|armourItems|gear|cybernetics>[].citation", type: "{ book?, page?, source? }", required: false, summary: `Provenance for author-owned text (ST-4): book (string), page (int | null), source (string, e.g. "homebrew"). Mirrors the pack's public citation shape (ST-1).` },
    { path: "tarot", type: "{ card?, text?, effect? }", required: false, summary: "The Emperor's Tarot / divination drawn at creation (\u21C4 Foundry bio.divination)." },
    { path: "weapons[].weight", type: "number \u2265 0 (kg)", required: false, summary: "Weapon weight \u2014 counts toward encumbrance while equipped." },
    { path: "weapons[].equipped", type: "bool (default true)", required: false, summary: "On the character (counts weight; available in combat). false = stored." },
    { path: "weapons[].clip", type: "{ max, value }", required: false, summary: "Magazine size and rounds remaining (consumed when ammo tracking lands)." },
    { path: "armourItems[]", type: "{ name, ap, locations[], weight?, equipped?, maxAgility?, qualities? }", required: false, summary: 'Worn armour as items: AP + covered locations ("all" or head/body/\u2026). Equipped items derive per-location AP (highest wins \u2014 armour does not stack); the flat `armour` block is a manual override used when no item is equipped.' },
    { path: "gear[]", type: "{ name, weight?, quantity?, equipped?, notes? }", required: false, summary: "Equipment. equipped=true (default) counts weight \xD7 quantity toward encumbrance; false = stored (quarters/ship)." },
    { path: "fatigue", type: "{ current }", required: false, summary: "Fatigue levels. Threshold is DERIVED: TB + WB (p.233; fatigueThreshold())." },
    { path: "psy", type: `{ rating, class: ${PSYKER_CLASSES2.join("|")}, sustained }`, required: false, summary: "Psy rating (0 = not a psyker), psyker class, powers currently sustained." },
    { path: "psychicPowers[]", type: "string | { name, discipline?, cost?, notes?, equipped? }", required: false, summary: "Known psychic powers. equipped=true (default) = in the active loadout / prepared; the power.* pipeline consumes these in Phase 6." },
    { path: "insanity", type: "{ points 0\u2013100, disorders[] }", required: false, summary: "Insanity points and acquired Mental Disorders." },
    { path: "corruption", type: "{ points 0\u2013100, malignancies[], mutations[] }", required: false, summary: "Corruption points, Malignancies, and Mutations." },
    { path: "wounds.critical", type: "int \u2265 0", required: false, summary: "Critical damage taken beyond 0 wounds (the crit-table severity)." },
    { path: "criticalInjuries[]", type: "string | { location?, effect, source? }", required: false, summary: "Lasting critical-injury effects (\u21C4 Foundry criticalInjury Items)." },
    { path: "amputations[]", type: AMPUTATION_KEYS.join(" | "), required: false, summary: "Missing limbs/organs (DH2 core p.251)." },
    { path: "size", type: "int 1\u201310", required: false, summary: "Size trait value (DH2 p.138; 4 = Average). Display + future to-hit modifiers." },
    { path: "movementModifier", type: "int \u221210\u201310", required: false, summary: "Manual movement adjustment: acts as an Agility-Bonus delta for the movement brackets ONLY (does not stack into any other AgB calculation)." },
    { path: "<weapons|armourItems|gear>[].description", type: "string", required: false, summary: "Free-text item description." },
    { path: "<weapons|armourItems|gear>[].dsl", type: "string (DSL source)", required: false, summary: 'Item-granted rules in the DSL. Applied at roll time ONLY while the item is equipped \u2014 e.g. `quality "Good Auspex" { on test.MODIFIERS when is_test("Tech-Use") then add modifier "auspex" = 20 }`.' },
    { path: "armour.<head|body|leftArm|rightArm|leftLeg|rightLeg>", type: "int \u2265 0", required: false, summary: "Armour points by hit location." },
    { path: "wounds", type: "{ max, current }", required: false, summary: "Wound track (carried, not yet consumed by the attack loop)." },
    { path: "fate", type: "{ max, current }", required: false, summary: "Fate points (carried, not yet consumed)." },
    { path: "talents", type: "(string | {name, level?, ref?, dsl?})[]", required: false, summary: 'Talent list. "Name (X)" strings or {name, \u2026} objects (ref/dsl per the builder addendum).' },
    { path: "traits", type: "(string | {name, level?, ref?, dsl?})[]", required: false, summary: "Trait list (innate DH2.0 traits, e.g. Brutal Charge (3), Daemonic (4)). Traits are granted, never XP-purchased." },
    { path: "conditions", type: "(string | {name, severity, duration, location})[]", required: false, summary: "Active Conditions (Stunned, On Fire, \u2026)." },
    { path: "circumstances", type: "(string | {name, severity})[]", required: false, summary: "Environmental Circumstances (Darkness, Haywire Field, \u2026)." },
    { path: "weapons[]", type: "weapon", required: false, summary: "Weapon profiles (see weapon fields)." },
    { path: "weapons[].name", type: "string", required: true, summary: "Weapon name." },
    { path: "weapons[].class", type: WEAPON_CLASSES.join(" | "), required: false, summary: 'Weapon class; "melee" and "thrown" drive Strength-Bonus damage.' },
    { path: "weapons[].damage", type: 'string "XdY+Z"', required: true, summary: "Damage formula." },
    { path: "weapons[].pen", type: "int \u2265 0", required: false, summary: "Penetration." },
    { path: "weapons[].damageType", type: DAMAGE_TYPES.join(" | "), required: false, summary: "Damage type." },
    { path: "weapons[].rof", type: "{ single, burst, full }", required: false, summary: "Rate of fire (burst/full as ints)." },
    { path: "weapons[].qualities", type: "(string | {name, level})[]", required: false, summary: "Weapon qualities." },
    { path: "weapons[].craftsmanship", type: CRAFTSMANSHIP.join(" | "), required: false, summary: "Craftsmanship tier." },
    { path: "weapons[].sbMultiplier", type: "int 0\u20132", required: false, summary: "Strength-Bonus multiple added to damage for melee/thrown (default 1 for melee)." },
    { path: "field", type: "{ rating, overloadMax }", required: false, summary: "Force field (absorbs on roll \u2264 rating; overloads on roll \u2264 overloadMax)." },
    { path: "source", type: "{ adapter, ... }", required: false, summary: "Import provenance (adapter name, source identifiers, timestamp)." }
  ];
  function emptyCharacter(name = "New Character") {
    return {
      schemaVersion: CHARACTER_SCHEMA_VERSION,
      kind: "dh2.character",
      name,
      system: "dh2",
      characteristics: Object.fromEntries(CHARACTERISTIC_KEYS.map((k) => [k, { base: 30, advances: 0, modifiers: [] }])),
      unnatural: Object.fromEntries(UNNATURAL_KEYS.map((k) => [k, 0])),
      armour: Object.fromEntries(ARMOUR_KEYS.map((k) => [k, 0])),
      wounds: { max: 10, current: 10, critical: 0 },
      fate: { max: 2, current: 2 },
      fatigue: { current: 0 },
      skills: {},
      xp: { total: 0, ledger: [] },
      aptitudes: [],
      tarot: {},
      psy: { rating: 0, class: "none", sustained: 0 },
      psychicPowers: [],
      insanity: { points: 0, disorders: [] },
      corruption: { points: 0, malignancies: [], mutations: [] },
      criticalInjuries: [],
      amputations: [],
      talents: [],
      traits: [],
      conditions: [],
      circumstances: [],
      weapons: [],
      armourItems: [],
      gear: [],
      field: { rating: 0, overloadMax: 0 },
      origin: { homeworld: null, background: null, role: null, eliteAdvances: [] },
      influence: 0,
      weaponTrainings: [],
      cybernetics: [],
      extensions: {}
    };
  }
  function armourByLocation(doc) {
    const worn = (doc.armourItems ?? []).filter((a) => a.equipped !== false);
    if (!worn.length) return { ...Object.fromEntries(ARMOUR_KEYS.map((k) => [k, 0])), ...doc.armour ?? {} };
    const out = Object.fromEntries(ARMOUR_KEYS.map((k) => [k, 0]));
    for (const a of worn) {
      const locs = (a.locations ?? ["all"]).includes("all") ? ARMOUR_KEYS : a.locations;
      for (const l of locs) if (l in out) out[l] = Math.max(out[l], a.ap ?? 0);
    }
    return out;
  }
  function characteristicTotal(doc, key) {
    const c = doc.characteristics?.[key];
    if (typeof c === "number") return c;
    if (!c || typeof c !== "object") return 0;
    return (c.base ?? 0) + 5 * (c.advances ?? 0) + modifierTotal(c.modifiers);
  }
  var isInt = (v) => Number.isInteger(v);
  var isNonNegInt = (v) => Number.isInteger(v) && v >= 0;
  var isNamedEntry = (v) => typeof v === "string" || v && typeof v === "object" && typeof v.name === "string";
  function validateCharacter(doc, opts = {}) {
    const errors = [], warnings = [];
    const err = (path, message) => errors.push({ path, message });
    const warn = (path, message) => warnings.push({ path, message });
    const checkRefDsl = (entry, path) => {
      if (!entry || typeof entry !== "object") return;
      if (entry.ref !== void 0) {
        if (typeof entry.ref !== "string") err(`${path}.ref`, "String ref required (dh2:<type>:<snake_id>)");
        else if (!REF_PATTERN.test(entry.ref)) warn(`${path}.ref`, `Ref "${entry.ref}" does not match <system>:<type>:<snake_id>`);
      }
      if (entry.dsl !== void 0 && typeof entry.dsl !== "string") err(`${path}.dsl`, "String (DSL source) required");
    };
    const checkProse = (entry, path) => {
      if (!entry || typeof entry !== "object") return;
      if (entry.description !== void 0 && typeof entry.description !== "string") err(`${path}.description`, "String required");
      if (entry.citation !== void 0) {
        const c = entry.citation;
        if (!c || typeof c !== "object" || Array.isArray(c)) err(`${path}.citation`, "Object { book?, page?, source? } required");
        else {
          if (c.book !== void 0 && typeof c.book !== "string") err(`${path}.citation.book`, "String required");
          if (c.page !== void 0 && c.page !== null && !isInt(c.page)) err(`${path}.citation.page`, "Integer or null required");
          if (c.source !== void 0 && typeof c.source !== "string") err(`${path}.citation.source`, "String required");
        }
      }
      if (typeof entry.description === "string" && typeof entry.ref === "string" && PACK_REFS.has(entry.ref)) {
        warn(path, `description present but ref '${entry.ref}' resolves in the pack \u2014 canon text is resolved by ref`);
      }
    };
    if (!doc || typeof doc !== "object") return { ok: false, errors: [{ path: "", message: "Not an object" }], warnings };
    if (!isInt(doc.schemaVersion)) err("schemaVersion", "Required integer");
    else if (doc.schemaVersion > CHARACTER_SCHEMA_VERSION) warn("schemaVersion", `Document is v${doc.schemaVersion}; this build knows v${CHARACTER_SCHEMA_VERSION} \u2014 fields may be ignored`);
    if (doc.kind !== "dh2.character") err("kind", 'Must be "dh2.character"');
    if (typeof doc.name !== "string" || !doc.name.trim()) err("name", "Required non-empty string");
    if (doc.system !== void 0 && typeof doc.system !== "string") err("system", "Must be a string");
    const checkModifiers = (mods, path) => {
      if (mods === void 0) return;
      if (!Array.isArray(mods)) {
        err(path, "Must be an array of { value, source?, note? }");
        return;
      }
      mods.forEach((m, i) => {
        if (!isModifier(m)) err(`${path}[${i}]`, "Must be { value: int, source?: string, note?: string }");
      });
    };
    if (!doc.characteristics || typeof doc.characteristics !== "object") err("characteristics", "Required object");
    else {
      for (const k of CHARACTERISTIC_KEYS) {
        const v = doc.characteristics[k];
        if (v === void 0) {
          err(`characteristics.${k}`, "Required");
          continue;
        }
        if (isInt(v)) {
          if (v < 0 || v > 200) err(`characteristics.${k}`, "Integer 0\u2013200 required");
          continue;
        }
        if (!v || typeof v !== "object") {
          err(`characteristics.${k}`, "{ base, advances, modifiers[] } (or a flat int) required");
          continue;
        }
        if (!isInt(v.base) || v.base < 0 || v.base > 200) err(`characteristics.${k}.base`, "Integer 0\u2013200 required");
        if (v.advances !== void 0 && (!isInt(v.advances) || v.advances < 0 || v.advances > 5)) err(`characteristics.${k}.advances`, "Integer 0\u20135 required");
        checkModifiers(v.modifiers, `characteristics.${k}.modifiers`);
      }
      for (const k of Object.keys(doc.characteristics)) if (!CHARACTERISTIC_KEYS.includes(k)) warn(`characteristics.${k}`, "Unknown characteristic (ignored)");
    }
    if (doc.skills !== void 0) {
      if (!doc.skills || typeof doc.skills !== "object" || Array.isArray(doc.skills)) err("skills", "Must be an object keyed by skill name");
      else for (const [name, s] of Object.entries(doc.skills)) {
        const canonical = canonicalSkillName(name);
        if (!canonical) {
          warn(`skills.${name}`, "Not a DH2 core skill name (kept, but skillTarget will not resolve it)");
          continue;
        }
        if (!s || typeof s !== "object") {
          err(`skills.${name}`, "Must be an object");
          continue;
        }
        const specialist = !!SKILL_DEFS[canonical].specialist;
        if (s.advances !== void 0 && (!isInt(s.advances) || s.advances < 0 || s.advances > 4)) err(`skills.${name}.advances`, "Integer 0\u20134 required");
        if (s.characteristic !== void 0 && !CHARACTERISTIC_KEYS.includes(s.characteristic)) err(`skills.${name}.characteristic`, `One of: ${CHARACTERISTIC_KEYS.join(", ")}`);
        checkModifiers(s.modifiers, `skills.${name}.modifiers`);
        if (s.specialities !== void 0) {
          if (!specialist) warn(`skills.${name}.specialities`, `${canonical} is not a specialist skill (entries ignored by skillTarget)`);
          if (!s.specialities || typeof s.specialities !== "object") err(`skills.${name}.specialities`, "Must be an object keyed by speciality");
          else for (const [spec, sv] of Object.entries(s.specialities)) {
            if (!sv || typeof sv !== "object") {
              err(`skills.${name}.specialities.${spec}`, "Must be an object");
              continue;
            }
            if (sv.advances !== void 0 && (!isInt(sv.advances) || sv.advances < 0 || sv.advances > 4)) err(`skills.${name}.specialities.${spec}.advances`, "Integer 0\u20134 required");
            checkModifiers(sv.modifiers, `skills.${name}.specialities.${spec}.modifiers`);
          }
        }
        if (specialist && s.advances) warn(`skills.${name}.advances`, "Specialist skill \u2014 per-speciality advances are what skillTarget reads");
      }
    }
    if (doc.xp !== void 0) {
      if (!doc.xp || typeof doc.xp !== "object") err("xp", "Must be { total, spent?, ledger[] }");
      else {
        if (doc.xp.total !== void 0 && !isNonNegInt(doc.xp.total)) err("xp.total", "Non-negative integer required");
        if (doc.xp.spent !== void 0 && !isNonNegInt(doc.xp.spent)) err("xp.spent", "Non-negative integer required");
        if (doc.xp.ledger !== void 0) {
          if (!Array.isArray(doc.xp.ledger)) err("xp.ledger", "Must be an array");
          else doc.xp.ledger.forEach((e, i) => {
            if (!e || typeof e !== "object" || typeof e.name !== "string" || !isNonNegInt(e.cost)) {
              err(`xp.ledger[${i}]`, "{ name: string, cost: int \u2265 0, kind?, ref?, rank?, matches?, source?, date? } required");
              return;
            }
            if (e.kind !== void 0) {
              if (typeof e.kind !== "string") err(`xp.ledger[${i}].kind`, "String required");
              else if (!LEDGER_KINDS.includes(e.kind)) warn(`xp.ledger[${i}].kind`, `Unknown kind "${e.kind}" (known: ${LEDGER_KINDS.join(", ")})`);
            }
            if (e.ref !== void 0 && typeof e.ref !== "string") err(`xp.ledger[${i}].ref`, "String required");
            if (e.rank !== void 0 && (!isInt(e.rank) || e.rank < 1)) err(`xp.ledger[${i}].rank`, "Integer \u2265 1 required");
            if (e.matches !== void 0 && (!isInt(e.matches) || e.matches < 0 || e.matches > 2)) err(`xp.ledger[${i}].matches`, "Integer 0\u20132 required");
          });
        }
      }
    }
    if (doc.aptitudes !== void 0) {
      if (!Array.isArray(doc.aptitudes)) err("aptitudes", "Must be an array");
      else doc.aptitudes.forEach((a, i) => {
        if (!isNamedEntry(a)) err(`aptitudes[${i}]`, "Must be a string or { name, source? }");
      });
    }
    if (doc.tarot !== void 0) {
      if (!doc.tarot || typeof doc.tarot !== "object") err("tarot", "Must be { card?, text?, effect? }");
      else for (const p of ["card", "text", "effect"]) if (doc.tarot[p] !== void 0 && typeof doc.tarot[p] !== "string") err(`tarot.${p}`, "String required");
    }
    const isNonNegNum = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0;
    if (doc.armourItems !== void 0) {
      if (!Array.isArray(doc.armourItems)) err("armourItems", "Must be an array");
      else doc.armourItems.forEach((a, i) => {
        const at = (p) => `armourItems[${i}].${p}`;
        if (!a || typeof a !== "object") {
          err(`armourItems[${i}]`, "Must be an object");
          return;
        }
        if (typeof a.name !== "string" || !a.name.trim()) err(at("name"), "Required non-empty string");
        if (!isNonNegInt(a.ap)) err(at("ap"), "Non-negative integer AP required");
        if (a.locations !== void 0) {
          if (!Array.isArray(a.locations)) err(at("locations"), 'Must be an array ("all" or location keys)');
          else a.locations.forEach((l, li) => {
            if (l !== "all" && !ARMOUR_KEYS.includes(l)) warn(at(`locations[${li}]`), `Unknown location "${l}" (ignored)`);
          });
        }
        if (a.weight !== void 0 && !isNonNegNum(a.weight)) err(at("weight"), "Non-negative number (kg) required");
        if (a.equipped !== void 0 && typeof a.equipped !== "boolean") err(at("equipped"), "Boolean required");
        if (a.maxAgility !== void 0 && !isNonNegInt(a.maxAgility)) err(at("maxAgility"), "Non-negative integer required");
      });
    }
    if (doc.gear !== void 0) {
      if (!Array.isArray(doc.gear)) err("gear", "Must be an array");
      else doc.gear.forEach((g, i) => {
        const at = (p) => `gear[${i}].${p}`;
        if (!g || typeof g !== "object") {
          err(`gear[${i}]`, "Must be an object");
          return;
        }
        if (typeof g.name !== "string" || !g.name.trim()) err(at("name"), "Required non-empty string");
        if (g.weight !== void 0 && !isNonNegNum(g.weight)) err(at("weight"), "Non-negative number (kg) required");
        if (g.quantity !== void 0 && (!isInt(g.quantity) || g.quantity < 1)) err(at("quantity"), "Integer \u2265 1 required");
        if (g.equipped !== void 0 && typeof g.equipped !== "boolean") err(at("equipped"), "Boolean required");
      });
    }
    if (doc.fatigue !== void 0) {
      if (!doc.fatigue || typeof doc.fatigue !== "object") err("fatigue", "Must be { current }");
      else if (doc.fatigue.current !== void 0 && !isNonNegInt(doc.fatigue.current)) err("fatigue.current", "Non-negative integer required");
    }
    if (doc.psy !== void 0) {
      if (!doc.psy || typeof doc.psy !== "object") err("psy", "Must be { rating, class, sustained }");
      else {
        if (doc.psy.rating !== void 0 && !isNonNegInt(doc.psy.rating)) err("psy.rating", "Non-negative integer required");
        if (doc.psy.class !== void 0 && !PSYKER_CLASSES2.includes(doc.psy.class)) err("psy.class", `One of: ${PSYKER_CLASSES2.join(", ")}`);
        if (doc.psy.sustained !== void 0 && !isNonNegInt(doc.psy.sustained)) err("psy.sustained", "Non-negative integer required");
      }
    }
    if (doc.psychicPowers !== void 0) {
      if (!Array.isArray(doc.psychicPowers)) err("psychicPowers", "Must be an array");
      else doc.psychicPowers.forEach((p, i) => {
        if (!isNamedEntry(p)) {
          err(`psychicPowers[${i}]`, "Must be a string or { name, \u2026 }");
          return;
        }
        if (p && typeof p === "object") {
          checkRefDsl(p, `psychicPowers[${i}]`);
          checkProse(p, `psychicPowers[${i}]`);
          if (p.equipped !== void 0 && typeof p.equipped !== "boolean") err(`psychicPowers[${i}].equipped`, "Boolean required");
          if (p.cost !== void 0 && !isNonNegInt(p.cost)) err(`psychicPowers[${i}].cost`, "Non-negative integer required");
          for (const f of ["discipline", "notes"]) if (p[f] !== void 0 && typeof p[f] !== "string") err(`psychicPowers[${i}].${f}`, "String required");
        }
      });
    }
    for (const [block, lists] of [["insanity", ["disorders"]], ["corruption", ["malignancies", "mutations"]]]) {
      const b = doc[block];
      if (b === void 0) continue;
      if (!b || typeof b !== "object") {
        err(block, "Must be an object");
        continue;
      }
      if (b.points !== void 0 && (!isInt(b.points) || b.points < 0 || b.points > 100)) err(`${block}.points`, "Integer 0\u2013100 required");
      for (const ln of lists) {
        if (b[ln] === void 0) continue;
        if (!Array.isArray(b[ln])) {
          err(`${block}.${ln}`, "Must be an array");
          continue;
        }
        b[ln].forEach((e, i) => {
          if (!isNamedEntry(e)) err(`${block}.${ln}[${i}]`, "Must be a string or { name, \u2026 }");
        });
      }
    }
    if (doc.wounds?.critical !== void 0 && !isNonNegInt(doc.wounds.critical)) err("wounds.critical", "Non-negative integer required");
    if (doc.criticalInjuries !== void 0) {
      if (!Array.isArray(doc.criticalInjuries)) err("criticalInjuries", "Must be an array");
      else doc.criticalInjuries.forEach((c, i) => {
        const ok = typeof c === "string" || c && typeof c === "object" && typeof c.effect === "string";
        if (!ok) err(`criticalInjuries[${i}]`, "Must be a string or { location?, effect, source? }");
        else if (c && typeof c === "object" && c.location !== void 0 && !ARMOUR_KEYS.includes(c.location)) warn(`criticalInjuries[${i}].location`, `Unknown location "${c.location}"`);
      });
    }
    if (doc.amputations !== void 0) {
      if (!Array.isArray(doc.amputations)) err("amputations", "Must be an array");
      else doc.amputations.forEach((a, i) => {
        if (!AMPUTATION_KEYS.includes(a)) warn(`amputations[${i}]`, `Unknown part "${a}" (known: ${AMPUTATION_KEYS.join(", ")})`);
      });
    }
    if (doc.size !== void 0 && (!isInt(doc.size) || doc.size < 1 || doc.size > 10)) err("size", "Integer 1\u201310 required (4 = Average)");
    if (doc.movementModifier !== void 0 && (!isInt(doc.movementModifier) || doc.movementModifier < -10 || doc.movementModifier > 10)) err("movementModifier", "Integer \u221210\u201310 required");
    for (const listName of ["weapons", "armourItems", "gear"]) {
      (Array.isArray(doc[listName]) ? doc[listName] : []).forEach((item, i) => {
        if (item && typeof item === "object") {
          checkProse(item, `${listName}[${i}]`);
          if (item.dsl !== void 0 && typeof item.dsl !== "string") err(`${listName}[${i}].dsl`, "String (DSL source) required");
        }
      });
    }
    if (doc.unnatural !== void 0) {
      if (typeof doc.unnatural !== "object") err("unnatural", "Must be an object");
      else for (const [k, v] of Object.entries(doc.unnatural)) {
        if (!UNNATURAL_KEYS.includes(k)) warn(`unnatural.${k}`, "Unknown/unsupported unnatural characteristic (ignored)");
        else if (!isNonNegInt(v)) err(`unnatural.${k}`, "Non-negative integer required");
      }
    }
    if (doc.armour !== void 0) {
      if (typeof doc.armour !== "object") err("armour", "Must be an object");
      else for (const [k, v] of Object.entries(doc.armour)) {
        if (!ARMOUR_KEYS.includes(k)) warn(`armour.${k}`, "Unknown hit location (ignored)");
        else if (!isNonNegInt(v)) err(`armour.${k}`, "Non-negative integer required");
      }
    }
    for (const trackName of ["wounds", "fate"]) {
      const track = doc[trackName];
      if (track === void 0) continue;
      if (typeof track !== "object") {
        err(trackName, "Must be { max, current }");
        continue;
      }
      for (const p of ["max", "current"]) if (track[p] !== void 0 && !isInt(track[p])) err(`${trackName}.${p}`, "Integer required");
    }
    for (const listName of ["talents", "traits", "conditions", "circumstances"]) {
      const list = doc[listName];
      if (list === void 0) continue;
      if (!Array.isArray(list)) {
        err(listName, "Must be an array");
        continue;
      }
      list.forEach((entry, i) => {
        if (!isNamedEntry(entry)) {
          err(`${listName}[${i}]`, "Must be a string or { name, \u2026 } object");
          return;
        }
        if (listName === "talents" || listName === "traits") {
          checkRefDsl(entry, `${listName}[${i}]`);
          checkProse(entry, `${listName}[${i}]`);
        }
      });
    }
    if (doc.weapons !== void 0) {
      if (!Array.isArray(doc.weapons)) err("weapons", "Must be an array");
      else doc.weapons.forEach((w, i) => {
        const at = (p) => `weapons[${i}].${p}`;
        if (!w || typeof w !== "object") {
          err(`weapons[${i}]`, "Must be an object");
          return;
        }
        if (typeof w.name !== "string" || !w.name.trim()) err(at("name"), "Required non-empty string");
        if (typeof w.damage !== "string" || !/^\s*\d+\s*d\s*\d+\s*([+-]\s*\d+)?\s*$/i.test(w.damage)) err(at("damage"), 'Damage formula "XdY[+Z]" required');
        if (w.class !== void 0 && !WEAPON_CLASSES.includes(w.class)) err(at("class"), `One of: ${WEAPON_CLASSES.join(", ")}`);
        if (w.pen !== void 0 && !isNonNegInt(w.pen)) err(at("pen"), "Non-negative integer required");
        if (w.damageType !== void 0 && !DAMAGE_TYPES.includes(w.damageType)) err(at("damageType"), `One of: ${DAMAGE_TYPES.join(", ")}`);
        if (w.craftsmanship !== void 0 && !CRAFTSMANSHIP.includes(w.craftsmanship)) err(at("craftsmanship"), `One of: ${CRAFTSMANSHIP.join(", ")}`);
        if (w.qualities !== void 0) {
          if (!Array.isArray(w.qualities)) err(at("qualities"), "Must be an array");
          else w.qualities.forEach((q, qi) => {
            if (!isNamedEntry(q)) err(at(`qualities[${qi}]`), "Must be a string or { name, level }");
          });
        }
        if (w.rof !== void 0 && (typeof w.rof !== "object" || w.rof === null)) err(at("rof"), "Must be { single, burst, full }");
        if (w.sbMultiplier !== void 0 && (!isInt(w.sbMultiplier) || w.sbMultiplier < 0 || w.sbMultiplier > 2)) err(at("sbMultiplier"), "Integer 0\u20132 required");
        if (w.weight !== void 0 && !(typeof w.weight === "number" && Number.isFinite(w.weight) && w.weight >= 0)) err(at("weight"), "Non-negative number (kg) required");
        if (w.equipped !== void 0 && typeof w.equipped !== "boolean") err(at("equipped"), "Boolean required");
        if (w.clip !== void 0) {
          if (!w.clip || typeof w.clip !== "object") err(at("clip"), "Must be { max, value }");
          else for (const p of ["max", "value"]) if (w.clip[p] !== void 0 && !isNonNegInt(w.clip[p])) err(at(`clip.${p}`), "Non-negative integer required");
        }
      });
    }
    if (doc.field !== void 0) {
      if (typeof doc.field !== "object") err("field", "Must be { rating, overloadMax }");
      else for (const p of ["rating", "overloadMax"]) if (doc.field[p] !== void 0 && !isNonNegInt(doc.field[p])) err(`field.${p}`, "Non-negative integer required");
    }
    if (doc.origin !== void 0) {
      if (!doc.origin || typeof doc.origin !== "object" || Array.isArray(doc.origin)) err("origin", "Must be { homeworld?, background?, role?, eliteAdvances[] }");
      else {
        for (const k of ["homeworld", "background", "role"]) {
          const v = doc.origin[k];
          if (v === void 0 || v === null) continue;
          if (!isNamedEntry(v)) {
            err(`origin.${k}`, "Must be null, a string, or { name, ref? }");
            continue;
          }
          checkRefDsl(v, `origin.${k}`);
        }
        if (doc.origin.eliteAdvances !== void 0) {
          if (!Array.isArray(doc.origin.eliteAdvances)) err("origin.eliteAdvances", "Must be an array");
          else doc.origin.eliteAdvances.forEach((e, i) => {
            if (!isNamedEntry(e)) {
              err(`origin.eliteAdvances[${i}]`, "Must be a string or { name, ref?, cost? }");
              return;
            }
            checkRefDsl(e, `origin.eliteAdvances[${i}]`);
            if (e && typeof e === "object" && e.cost !== void 0 && !isNonNegInt(e.cost)) err(`origin.eliteAdvances[${i}].cost`, "Non-negative integer required");
          });
        }
      }
    }
    if (doc.influence !== void 0 && !isNonNegInt(doc.influence)) err("influence", "Non-negative integer required");
    if (doc.weaponTrainings !== void 0) {
      if (!Array.isArray(doc.weaponTrainings)) err("weaponTrainings", "Must be an array of strings");
      else doc.weaponTrainings.forEach((w, i) => {
        if (typeof w !== "string" || !w.trim()) err(`weaponTrainings[${i}]`, "Non-empty string required");
      });
    }
    if (doc.cybernetics !== void 0) {
      if (!Array.isArray(doc.cybernetics)) err("cybernetics", "Must be an array");
      else doc.cybernetics.forEach((c, i) => {
        if (!isNamedEntry(c)) {
          err(`cybernetics[${i}]`, "Must be a string or { name, location?, notes?, ref?, dsl? }");
          return;
        }
        if (c && typeof c === "object") {
          checkRefDsl(c, `cybernetics[${i}]`);
          checkProse(c, `cybernetics[${i}]`);
          for (const f of ["location", "notes"]) if (c[f] !== void 0 && typeof c[f] !== "string") err(`cybernetics[${i}].${f}`, "String required");
        }
      });
    }
    if (doc.extensions !== void 0 && (!doc.extensions || typeof doc.extensions !== "object" || Array.isArray(doc.extensions))) {
      err("extensions", "Must be an object of { <namespace>: any }");
    }
    if (doc.player !== void 0) {
      if (typeof doc.player !== "string") err("player", "String required");
      else if (!opts.allowPlayer) warn("player", "Player attribution present \u2014 omitted by default for privacy (pass { allowPlayer: true } to accept)");
    }
    if (doc.pools !== void 0 && (!doc.pools || typeof doc.pools !== "object" || Array.isArray(doc.pools))) err("pools", "Must be an object (reserved)");
    return { ok: errors.length === 0, errors, warnings };
  }
  function migrateCharacter(doc) {
    const d2 = { ...doc };
    switch (d2.schemaVersion) {
      case void 0:
      case 0:
        d2.schemaVersion = 1;
        d2.kind = d2.kind ?? "dh2.character";
      // fallthrough:
      case 1: {
        if (d2.characteristics && typeof d2.characteristics === "object") {
          d2.characteristics = Object.fromEntries(Object.entries(d2.characteristics).map(([k, v]) => [k, isFinite(v) && typeof v === "number" ? { base: v, advances: 0, modifiers: [] } : v]));
        }
        d2.skills ?? (d2.skills = {});
        d2.xp ?? (d2.xp = { total: 0, ledger: [] });
        d2.aptitudes ?? (d2.aptitudes = []);
        d2.tarot ?? (d2.tarot = {});
        d2.schemaVersion = 2;
      }
      case 2:
        d2.armourItems ?? (d2.armourItems = []);
        d2.gear ?? (d2.gear = []);
        d2.fatigue ?? (d2.fatigue = { current: 0 });
        d2.psy ?? (d2.psy = { rating: 0, class: "none", sustained: 0 });
        d2.psychicPowers ?? (d2.psychicPowers = []);
        d2.insanity ?? (d2.insanity = { points: 0, disorders: [] });
        d2.corruption ?? (d2.corruption = { points: 0, malignancies: [], mutations: [] });
        d2.criticalInjuries ?? (d2.criticalInjuries = []);
        d2.amputations ?? (d2.amputations = []);
        if (d2.wounds && typeof d2.wounds === "object") d2.wounds = { critical: 0, ...d2.wounds };
        d2.schemaVersion = 3;
      // fallthrough:
      case 3: {
        const normMember = (v) => v == null ? null : typeof v === "string" ? { name: v } : { ...v };
        const o = d2.origin && typeof d2.origin === "object" && !Array.isArray(d2.origin) ? d2.origin : {};
        d2.origin = {
          homeworld: normMember(o.homeworld ?? null),
          background: normMember(o.background ?? null),
          role: normMember(o.role ?? null),
          eliteAdvances: Array.isArray(o.eliteAdvances) ? o.eliteAdvances.map((e) => typeof e === "string" ? { name: e } : e) : []
        };
        d2.influence ?? (d2.influence = 0);
        d2.weaponTrainings ?? (d2.weaponTrainings = []);
        d2.cybernetics ?? (d2.cybernetics = []);
        d2.extensions ?? (d2.extensions = {});
        if (Array.isArray(d2.aptitudes)) d2.aptitudes = d2.aptitudes.map(normalizeAptitudeSource);
        d2.schemaVersion = 4;
      }
      case 4:
        break;
      default:
        break;
    }
    return d2;
  }
  function characterToCombatant(doc, { weaponIndex = 0, location = "body" } = {}) {
    const w = (doc.weapons ?? [])[weaponIndex];
    const ct = (k) => characteristicTotal(doc, k);
    return {
      name: doc.name,
      characteristics: { ws: ct("ws"), bs: ct("bs"), s: ct("s"), t: ct("t"), ag: ct("ag"), wp: ct("wp") },
      unnatural: { ...doc.unnatural ?? {} },
      weapon: w ? {
        name: w.name,
        isMelee: w.class === "melee",
        thrown: w.class === "thrown" || void 0,
        damage: w.damage,
        pen: w.pen ?? 0,
        damageType: w.damageType ?? "Impact",
        rof: { single: w.rof?.single !== false, burst: Number(w.rof?.burst) || 0, full: Number(w.rof?.full) || 0 },
        qualities: canonList(w.qualities),
        craftsmanship: w.craftsmanship ?? "Common",
        sbMultiplier: w.sbMultiplier ?? (w.class === "melee" || w.class === "thrown" ? 1 : 0)
      } : void 0,
      talents: canonList(doc.talents),
      traits: canonList(doc.traits),
      conditions: doc.conditions ?? [],
      circumstances: doc.circumstances ?? [],
      // psyker (Force weapons read the rating; the power.* pipeline reads all three)
      psyRating: doc.psy?.rating ?? 0,
      psykerClass: doc.psy?.class ?? "none",
      sustained: doc.psy?.sustained ?? 0,
      // defender-side extras (harmless on the attacker side):
      armour: armourByLocation(doc)[location] ?? 0,
      toughnessBonus: Math.floor(ct("t") / 10),
      unnaturalToughness: doc.unnatural?.t ?? 0,
      field: doc.field ?? { rating: 0, overloadMax: 0 }
    };
  }

  // api/data/chargen/divination-effects.mjs
  var DIVINATION_EFFECTS = {
    1: { ops: [], manual: true },
    // roll on Table 8-15: Malignancies
    2: { ops: [{ char: { per: 5 } }, { disorder: "Phobia" }] },
    6: { ops: [{ talent: "Jaded", fallback: { char: { wp: 2 } } }] },
    10: { ops: [{ char: { ag: -3 } }], manual: true },
    // + once-per-session crit escape
    14: { ops: [{ talent: "Hatred", specOpen: true, fallback: { char: { s: 2 } } }] },
    18: { ops: [
      { charChoice: { options: ["ag", "int"], delta: 3 } },
      { charChoice: { options: ["ws", "bs"], delta: -3 } }
    ] },
    22: { ops: [{ talent: "Quick Draw", fallback: { char: { ag: 2 } } }] },
    26: { ops: [{ char: { per: 3 } }], manual: true },
    // + per-session Corruption rider
    30: { ops: [{ char: { int: -3 } }], manual: true },
    // + per-session Corruption rider
    34: { ops: [
      { charChoice: { options: ["fel", "s"], delta: 3 } },
      { charChoice: { options: ["t", "wp"], delta: -3 } }
    ] },
    39: { ops: [], manual: true },
    // Mental Disorder selection rule
    44: { ops: [
      { charChoice: { options: ["t", "wp"], delta: 3 } },
      { charChoice: { options: ["fel", "s"], delta: -3 } }
    ] },
    50: { ops: [], manual: true },
    // Malignancy selection rule
    55: { ops: [
      { charChoice: { options: ["ws", "bs"], delta: 3 } },
      { charChoice: { options: ["ag", "int"], delta: -3 } }
    ] },
    60: { ops: [{ char: { per: -3 } }], manual: true },
    // + per-session Insanity rider
    64: { ops: [{ char: { wp: 3 } }], manual: true },
    // + per-session Insanity rider
    68: { ops: [{ char: { per: 2 } }], manual: true },
    // + Awareness re-roll vs Surprise
    72: { ops: [{ char: { t: -3 } }], manual: true },
    // + once-per-session +20 rider
    76: { ops: [{
      talent: "Resistance",
      specOptions: ["Cold", "Heat", "Fear"],
      fallback: { char: { t: 2 } }
    }] },
    80: { ops: [], manual: true },
    // per-session Fatigue reduction
    84: { ops: [{ talent: "Keen Intuition", fallback: { char: { int: 2 } } }] },
    88: { ops: [{ skill: "Dodge", fallback: { char: { ag: 2 } } }] },
    92: { ops: [{ talent: "Clues from the Crowds", fallback: { char: { fel: 2 } } }] },
    96: { ops: [], manual: true },
    // once-ever Fate-burn escape
    100: { ops: [{ fate: 1 }] }
  };

  // api/lib/advancement.mjs
  var CHAR_KEY_BY_NAME = {
    "weapon skill": "ws",
    "ballistic skill": "bs",
    "strength": "s",
    "toughness": "t",
    "agility": "ag",
    "intelligence": "int",
    "perception": "per",
    "willpower": "wp",
    "fellowship": "fel"
  };
  var DOC_CHAR_KEY_BY_PACK_KEY = {
    wil: "wp"
    // corpus "wil" (advancement.json aptitude table) → document "wp"
  };
  var docCharKey = (packKey) => DOC_CHAR_KEY_BY_PACK_KEY[packKey] ?? packKey;
  var norm2 = (s) => String(s ?? "").trim().toLowerCase();
  var entryName2 = (e) => e && typeof e === "object" ? String(e.name ?? "") : String(e ?? "");
  function aptitudeSet(doc) {
    const set = /* @__PURE__ */ new Set(["general"]);
    for (const a of doc.aptitudes ?? []) set.add(norm2(entryName2(a)));
    return set;
  }
  function aptitudeMatches(doc, itemAptitudes) {
    const have = aptitudeSet(doc);
    const wanted = new Set((itemAptitudes ?? []).map(norm2));
    let n = 0;
    for (const a of wanted) if (have.has(a)) n++;
    return Math.min(2, n);
  }
  function advanceCost(pack, spec) {
    const band = (m) => {
      if (![0, 1, 2].includes(m)) throw new Error(`matches must be 0|1|2, got ${m}`);
      return `matches_${m}`;
    };
    switch (spec.kind) {
      case "characteristic": {
        const col = pack.costs.characteristic[band(spec.matches)];
        if (!Number.isInteger(spec.rank) || spec.rank < 1 || spec.rank > col.length) throw new Error(`characteristic rank must be 1..${col.length}, got ${spec.rank}`);
        return col[spec.rank - 1];
      }
      case "skill": {
        const col = pack.costs.skill[band(spec.matches)];
        if (!Number.isInteger(spec.rank) || spec.rank < 1 || spec.rank > col.length) throw new Error(`skill rank must be 1..${col.length}, got ${spec.rank}`);
        return col[spec.rank - 1];
      }
      case "talent": {
        const tier = pack.costs.talent[`tier_${spec.tier}`];
        if (!tier) throw new Error(`talent tier must be 1..3, got ${spec.tier}`);
        return tier[band(spec.matches)];
      }
      case "psy_rating": {
        if (!Number.isInteger(spec.rank) || spec.rank < 1) throw new Error(`psy rating must be \u2265 1, got ${spec.rank}`);
        return pack.costs.psyRating.perRating * spec.rank;
      }
      case "elite_advance": {
        if (!Number.isInteger(spec.cost) || spec.cost < 0) throw new Error("elite advance needs its entry xpCost");
        return spec.cost;
      }
      default:
        throw new Error(`unknown advance kind "${spec.kind}"`);
    }
  }
  function xpSummary(doc) {
    const total = doc.xp?.total ?? 0;
    const spent = (doc.xp?.ledger ?? []).reduce((a, e) => a + (e.cost || 0), 0);
    return { total, spent, remaining: total - spent };
  }
  function checkPrerequisites(doc, prerequisites) {
    const problems = [];
    let met = true;
    const talentNames = (doc.talents ?? []).map((t) => norm2(entryName2(t)));
    const checkOne = (p) => {
      const s = String(p).trim();
      const chr = s.match(/^(ws|bs|s|t|ag|int|per|wp|fel|weapon skill|ballistic skill|strength|toughness|agility|intelligence|perception|willpower|fellowship)\s+(\d+)$/i);
      if (chr) {
        const key = CHAR_KEY_BY_NAME[norm2(chr[1])] ?? norm2(chr[1]);
        return characteristicTotal(doc, key) >= Number(chr[2]);
      }
      const psy = s.match(/^psy rating (\d+)$/i);
      if (psy) return (doc.psy?.rating ?? 0) >= Number(psy[1]);
      const inf = s.match(/^influence\s+(\d+)$/i);
      if (inf) return (doc.influence ?? 0) >= Number(inf[1]);
      const heldEa = (name) => (doc.origin?.eliteAdvances ?? []).some((e) => norm2(entryName2(e)) === norm2(name));
      const noEa = s.match(/^no\s+(.+?)\s+elite advance\b/i);
      if (noEa) return !heldEa(noEa[1]);
      const ea = s.match(/^(.+?)\s+elite advance$/i);
      if (ea) return heldEa(ea[1]);
      const bg = s.match(/^(.+?)\s+background$/i);
      if (bg) return norm2(entryName2(doc.origin?.background ?? "")) === norm2(bg[1]);
      const base = norm2(s).replace(/\s*\(.*\)$/, "");
      if (talentNames.some((n) => n === norm2(s) || n.replace(/\s*\(.*\)$/, "") === base)) return true;
      return null;
    };
    for (const p of prerequisites ?? []) {
      const alternatives = String(p).split(/\s+or\s+/i);
      const results = alternatives.map(checkOne);
      if (results.some((r) => r === true)) continue;
      if (results.every((r) => r === null)) {
        problems.push(`unverified prerequisite: "${p}"`);
        continue;
      }
      met = false;
      problems.push(`unmet prerequisite: "${p}"`);
    }
    return { met, problems };
  }
  var skillEntryFor = (doc, canonical) => {
    const key = Object.keys(doc.skills ?? {}).find((k) => canonicalSkillName(k) === canonical);
    return key ? doc.skills[key] : null;
  };
  var specListFor = (lists, base) => (lists ?? []).find((l) => norm2(l.name) === norm2(String(base ?? "")));
  function listAvailableAdvances(doc, pack, { includeHeld = false, specLists: specLists2 = [] } = {}) {
    const { remaining } = xpSummary(doc);
    const out = [];
    const push = (a) => out.push({ ...a, affordable: a.cost <= remaining });
    for (const [packKey, aptPair] of Object.entries(pack.characteristicAptitudes)) {
      const key = docCharKey(packKey);
      const c = doc.characteristics?.[key];
      const cur = (typeof c === "number" ? 0 : c?.advances) ?? 0;
      const max = pack.costs.characteristic.matches_2.length;
      if (cur >= max) continue;
      const matches2 = aptitudeMatches(doc, aptPair);
      push({
        kind: "characteristic",
        ref: key,
        name: `${key.toUpperCase()} advance ${cur + 1}`,
        rank: cur + 1,
        matches: matches2,
        cost: advanceCost(pack, { kind: "characteristic", matches: matches2, rank: cur + 1 }),
        prereqsMet: true,
        prereqProblems: []
      });
    }
    for (const s of pack.skills) {
      const matches2 = aptitudeMatches(doc, s.aptitudes);
      const canonical = canonicalSkillName(s.name);
      const entry = canonical ? skillEntryFor(doc, canonical) : null;
      const nextFor = (advances, speciality) => {
        if (advances >= 4) return;
        push({
          kind: "skill",
          ref: s.ref,
          name: speciality ? `${s.name} (${speciality})` : s.name,
          rank: advances + 1,
          matches: matches2,
          speciality: speciality ?? void 0,
          cost: advanceCost(pack, { kind: "skill", matches: matches2, rank: advances + 1 }),
          prereqsMet: true,
          prereqProblems: []
        });
      };
      if (s.specialist) {
        for (const [spec, sv] of Object.entries(entry?.specialities ?? {})) nextFor(sv.advances ?? 0, spec);
        push({
          kind: "skill",
          ref: s.ref,
          name: `${s.name} (new speciality)`,
          rank: 1,
          matches: matches2,
          speciality: null,
          cost: advanceCost(pack, { kind: "skill", matches: matches2, rank: 1 }),
          prereqsMet: true,
          prereqProblems: []
        });
      } else {
        nextFor(entry?.advances ?? 0, null);
      }
    }
    const heldEAs = new Set((doc.origin?.eliteAdvances ?? []).map((e) => norm2(entryName2(e))));
    const held = new Set((doc.talents ?? []).map((t) => norm2(entryName2(t)).replace(/\s*\(.*\)$/, "")));
    for (const t of pack.talents) {
      if (t.eliteAdvance) {
        const gate = pack.eliteAdvances.find((e) => e.id === t.eliteAdvance);
        if (!gate || !heldEAs.has(norm2(gate.name))) continue;
      }
      const isHeld = !t.specialist && held.has(norm2(t.name));
      if (isHeld && !includeHeld) continue;
      const matches2 = aptitudeMatches(doc, t.aptitudes);
      const { met, problems } = checkPrerequisites(doc, t.prerequisites);
      push({
        kind: "talent",
        ref: t.ref,
        name: t.name,
        tier: t.tier,
        matches: matches2,
        ...isHeld && { held: true },
        // already on the sheet — display-only row
        ...t.specialist && { specialist: true },
        // needs a sub-selection to buy
        // system-defined specialization set (spec_list) → dropdown; open
        // lists (RAW "Other…") also accept a write-in; no list → write-in
        ...t.specialist && specListFor(specLists2, t.name) && {
          specOptions: specListFor(specLists2, t.name).options,
          specOpen: !!specListFor(specLists2, t.name).open
        },
        cost: advanceCost(pack, { kind: "talent", matches: matches2, tier: t.tier }),
        prereqsMet: met,
        prereqProblems: problems
      });
    }
    const isPsyker = (doc.psy?.rating ?? 0) > 0 || (doc.origin?.eliteAdvances ?? []).some((e) => /psyker/i.test(entryName2(e)));
    if (isPsyker) {
      const next = (doc.psy?.rating ?? 0) + 1;
      push({
        kind: "psy_rating",
        ref: "psy.rating",
        name: `Psy Rating ${next}`,
        rank: next,
        matches: 0,
        cost: advanceCost(pack, { kind: "psy_rating", rank: next }),
        prereqsMet: true,
        prereqProblems: []
      });
    }
    for (const e of pack.eliteAdvances) {
      if (heldEAs.has(norm2(e.name)) || e.xpCost == null) continue;
      const { met, problems } = checkPrerequisites(
        doc,
        typeof e.prerequisites === "string" ? [e.prerequisites] : e.prerequisites
      );
      push({
        kind: "elite_advance",
        ref: e.ref,
        name: e.name,
        matches: 0,
        cost: e.xpCost,
        prereqsMet: met,
        prereqProblems: problems
      });
    }
    return out;
  }
  var today = () => (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  function eliteGrants(ea) {
    const grants = [];
    for (const raw of ea?.instantChanges ?? []) {
      const s = String(raw).trim();
      let m;
      if (m = s.match(/^gains?\s+(?:the\s+)?(.+?)\s+trait\b/i)) grants.push({ kind: "trait", name: m[1], raw: s });
      else if (m = s.match(/^gains?\s+(?:the\s+)?(.+?)\s+talent\b/i)) grants.push({ kind: "talent", name: m[1], raw: s });
      else if (m = s.match(/^gains?\s+(?:the\s+)?(.+?)\s+aptitude\b/i)) grants.push({ kind: "aptitude", name: m[1], raw: s });
      else if (m = s.match(/^gains?\s+(?:a\s+|the\s+)?psy rating\s+(?:of\s+)?(\d+)/i)) grants.push({ kind: "psy_rating", rating: Number(m[1]), raw: s });
      else if (m = s.match(/^gains?\s+(?:the\s+)?(.+?)\s+skill\b(?:.*?\brank\s+(\d+))?/i)) {
        const spec = m[1].match(/^(.+?)\s*\(([^)]+)\)\s*$/);
        grants.push({
          kind: "skill",
          name: spec ? spec[1] : m[1],
          ...spec && { speciality: spec[2] },
          rank: m[2] ? Number(m[2]) : 1,
          raw: s
        });
      } else grants.push({ kind: "note", text: s, raw: s });
    }
    return grants;
  }
  function applyGrantTo(d2, pack, grant, source) {
    var _a, _b, _c, _d, _e;
    const aptSource = /^elite advance/i.test(source) ? "elite_advance" : "extra";
    let label = grant.name ?? grant.text ?? "";
    let ledgerKind = "other";
    switch (grant.kind) {
      case "talent":
        if (!(d2.talents ?? []).some((t) => norm2(entryName2(t)) === norm2(grant.name)))
          (d2.talents ?? (d2.talents = [])).push({ name: grant.name, ...grant.ref && { ref: grant.ref } });
        ledgerKind = "talent";
        break;
      case "trait":
        if (!(d2.traits ?? []).some((t) => norm2(entryName2(t)) === norm2(grant.name)))
          (d2.traits ?? (d2.traits = [])).push({ name: grant.name, ...grant.ref && { ref: grant.ref } });
        break;
      case "aptitude":
        if (!(d2.aptitudes ?? []).some((a) => norm2(entryName2(a)) === norm2(grant.name)))
          (d2.aptitudes ?? (d2.aptitudes = [])).push({ name: grant.name, source: aptSource });
        break;
      case "skill": {
        const canonical = canonicalSkillName(grant.name);
        if (!canonical) throw new Error(`unknown skill "${grant.name}"`);
        d2.skills ?? (d2.skills = {});
        const rank = grant.rank ?? 1;
        if (grant.speciality) {
          const entry2 = (_a = d2.skills)[canonical] ?? (_a[canonical] = { specialities: {} });
          entry2.specialities ?? (entry2.specialities = {});
          const sv = (_b = entry2.specialities)[_c = grant.speciality] ?? (_b[_c] = { advances: 0 });
          sv.advances = Math.max(sv.advances ?? 0, rank);
        } else {
          const entry2 = (_d = d2.skills)[canonical] ?? (_d[canonical] = { advances: 0 });
          entry2.advances = Math.max(entry2.advances ?? 0, rank);
        }
        label = grant.speciality ? `${canonical} (${grant.speciality})` : canonical;
        ledgerKind = "skill";
        break;
      }
      case "psy_rating":
        d2.psy ?? (d2.psy = { rating: 0, class: "none", sustained: 0 });
        d2.psy.rating = Math.max(d2.psy.rating ?? 0, grant.rating ?? 1);
        if (d2.psy.class === "none") d2.psy.class = "bound";
        label = `Psy Rating ${d2.psy.rating}`;
        ledgerKind = "psy_rating";
        break;
      case "note":
        break;
      default:
        throw new Error(`unknown grant kind "${grant.kind}"`);
    }
    const entry = {
      name: label,
      cost: 0,
      kind: ledgerKind,
      grantKind: grant.kind,
      // what to re-apply on replay
      ...grant.ref && { ref: grant.ref },
      ...grant.rank !== void 0 && { rank: grant.rank },
      ...grant.kind === "psy_rating" && grant.rating !== void 0 && { rank: grant.rating },
      ...grant.speciality && { speciality: grant.speciality },
      source,
      date: today()
    };
    d2.xp ?? (d2.xp = { total: 0, ledger: [] });
    ((_e = d2.xp).ledger ?? (_e.ledger = [])).push(entry);
    return entry;
  }
  function applyGrant(doc, pack, grant, { source = "grant" } = {}) {
    const d2 = structuredClone(doc);
    const entry = applyGrantTo(d2, pack, grant, source);
    return { doc: d2, entry };
  }
  function applyDivination(doc, pack, { roll, choices = {}, source } = {}) {
    var _a, _b, _c;
    if (!Number.isInteger(roll) || roll < 1 || roll > 100) {
      throw new Error("divination roll must be an integer 1-100");
    }
    const row = (pack.divinations ?? []).find((r) => roll >= r.range[0] && roll <= r.range[1]);
    if (!row) throw new Error(`no divination row covers roll ${roll} (pack has no divinations table?)`);
    const enc = DIVINATION_EFFECTS[row.range[0]];
    if (!enc) throw new Error(`no effect encoding for divination row ${row.range[0]}-${row.range[1]}`);
    const d2 = structuredClone(doc);
    const src = source ?? `Divination (Table 2-9, roll ${roll})`;
    const before = (d2.xp?.ledger ?? []).length;
    const pendingChoices = [];
    const CHAR_LABEL = Object.fromEntries(
      Object.entries(CHAR_KEY_BY_NAME).map(([name, key]) => [
        key,
        name.replace(/\b\w/g, (c) => c.toUpperCase())
      ])
    );
    const addCharMod = (key, delta) => {
      var _a2;
      const c = d2.characteristics?.[key];
      if (!c || typeof c !== "object") throw new Error(`characteristics not generated yet (missing ${key})`);
      (c.modifiers ?? (c.modifiers = [])).push({ value: delta, source: "Divination (Table 2-9)" });
      d2.xp ?? (d2.xp = { total: 0, ledger: [] });
      ((_a2 = d2.xp).ledger ?? (_a2.ledger = [])).push({
        name: `${CHAR_LABEL[key]} ${delta > 0 ? "+" : ""}${delta}`,
        cost: 0,
        kind: "divination",
        grantKind: "note",
        source: src,
        date: today()
      });
    };
    const applyFallback = (fb) => {
      for (const [k, delta] of Object.entries(fb?.char ?? {})) addCharMod(k, delta);
    };
    const holdsTalent = (base) => (d2.talents ?? []).some((t) => norm2(entryName2(t)) === norm2(base) || norm2(entryName2(t)).startsWith(`${norm2(base)} (`));
    for (const op of enc.ops) {
      if (op.char) {
        for (const [k, delta] of Object.entries(op.char)) addCharMod(k, delta);
      } else if (op.charChoice) {
        const { options, delta } = op.charChoice;
        const key = `Divination: ${delta > 0 ? "+" : ""}${delta} ${options.map((o) => CHAR_LABEL[o]).join(" or ")}`;
        const picked = choices[key];
        if (picked) {
          const k = options.find((o) => o === picked || CHAR_LABEL[o] === picked);
          if (!k) throw new Error(`"${picked}" is not an option for ${key}`);
          addCharMod(k, delta);
        } else {
          pendingChoices.push({ key, options: options.map((o) => CHAR_LABEL[o]), label: key });
        }
      } else if (op.talent) {
        if (holdsTalent(op.talent)) {
          applyFallback(op.fallback);
        } else if (op.specOptions || op.specOpen) {
          const key = `Divination: ${op.talent}`;
          const picked = choices[key];
          if (picked) {
            applyGrantTo(d2, pack, { kind: "talent", name: picked }, src);
          } else {
            pendingChoices.push({
              key,
              base: op.talent,
              label: key,
              options: op.specOptions ? op.specOptions.map((s) => `${op.talent} (${s})`) : null
            });
          }
        } else {
          applyGrantTo(d2, pack, { kind: "talent", name: op.talent }, src);
        }
      } else if (op.skill) {
        const known = (d2.skills?.[op.skill]?.advances ?? 0) >= 1;
        if (known) applyFallback(op.fallback);
        else applyGrantTo(d2, pack, { kind: "skill", name: op.skill, rank: 1 }, src);
      } else if (op.disorder) {
        d2.insanity ?? (d2.insanity = { points: 0, disorders: [] });
        ((_a = d2.insanity).disorders ?? (_a.disorders = [])).push({ name: op.disorder });
        d2.xp ?? (d2.xp = { total: 0, ledger: [] });
        ((_b = d2.xp).ledger ?? (_b.ledger = [])).push({
          name: `${op.disorder} (Mental Disorder)`,
          cost: 0,
          kind: "divination",
          grantKind: "note",
          source: src,
          date: today()
        });
      } else if (op.fate) {
        d2.fate ?? (d2.fate = { max: 0, current: 0 });
        d2.fate.max += op.fate;
        d2.fate.current += op.fate;
        d2.xp ?? (d2.xp = { total: 0, ledger: [] });
        ((_c = d2.xp).ledger ?? (_c.ledger = [])).push({
          name: `Fate threshold ${op.fate > 0 ? "+" : ""}${op.fate}`,
          cost: 0,
          kind: "divination",
          grantKind: "note",
          source: src,
          date: today()
        });
      } else {
        throw new Error(`unknown divination op ${JSON.stringify(op)}`);
      }
    }
    return {
      doc: d2,
      entries: (d2.xp?.ledger ?? []).slice(before),
      pendingChoices,
      manual: enc.manual === true,
      row
    };
  }
  function applyAdvance(doc, pack, advance, { confirmed = false, override = false, source } = {}) {
    var _a, _b, _c, _d, _e, _f;
    const d2 = structuredClone(doc);
    if (advance.prereqsMet === false && !confirmed && !override) throw new Error(`prerequisites unmet: ${(advance.prereqProblems ?? []).join("; ")} (pass confirmed:true to override)`);
    const purchasedName = advance.speciality ? `${String(advance.name ?? "").replace(/\s*\([^)]*\)\s*$/, "")} (${advance.speciality})` : advance.name;
    switch (advance.kind) {
      case "characteristic": {
        const key = docCharKey(advance.ref);
        let c = d2.characteristics[key];
        if (typeof c === "number") {
          c = d2.characteristics[key] = { base: c, advances: 0, modifiers: [] };
        }
        if (!c) throw new Error(`unknown characteristic "${advance.ref}"`);
        if ((c.advances ?? 0) + 1 !== advance.rank) throw new Error(`rank ${advance.rank} skips (current advances: ${c.advances ?? 0})`);
        c.advances = advance.rank;
        break;
      }
      case "skill": {
        const packSkill = pack.skills.find((s) => s.ref === advance.ref);
        const canonical = canonicalSkillName(packSkill?.name ?? "");
        if (!canonical) throw new Error(`unknown skill ref "${advance.ref}"`);
        d2.skills ?? (d2.skills = {});
        if (packSkill.specialist) {
          if (!advance.speciality) throw new Error("specialist skill advance needs a speciality");
          const entry2 = (_a = d2.skills)[canonical] ?? (_a[canonical] = { specialities: {} });
          entry2.specialities ?? (entry2.specialities = {});
          const sv = (_b = entry2.specialities)[_c = advance.speciality] ?? (_b[_c] = { advances: 0 });
          if ((sv.advances ?? 0) + 1 !== advance.rank) throw new Error(`rank ${advance.rank} skips (current: ${sv.advances ?? 0})`);
          sv.advances = advance.rank;
        } else {
          const entry2 = (_d = d2.skills)[canonical] ?? (_d[canonical] = { advances: 0 });
          if ((entry2.advances ?? 0) + 1 !== advance.rank) throw new Error(`rank ${advance.rank} skips (current: ${entry2.advances ?? 0})`);
          entry2.advances = advance.rank;
        }
        break;
      }
      case "talent": {
        const packTalent = pack.talents.find((t) => t.ref === advance.ref);
        if (packTalent?.specialist && !advance.speciality && !/\(.+\)\s*$/.test(String(advance.name ?? ""))) {
          throw new Error("specialist talent needs a specialization");
        }
        const name = purchasedName;
        const held = (d2.talents ?? []).some((t) => norm2(entryName2(t)) === norm2(name));
        if (held) throw new Error(`talent already held: ${name}`);
        (d2.talents ?? (d2.talents = [])).push({ name, ref: advance.ref });
        break;
      }
      case "psy_rating": {
        d2.psy ?? (d2.psy = { rating: 0, class: "bound", sustained: 0 });
        if (d2.psy.rating + 1 !== advance.rank) throw new Error(`psy rating ${advance.rank} skips (current: ${d2.psy.rating})`);
        d2.psy.rating = advance.rank;
        if (d2.psy.class === "none") d2.psy.class = "bound";
        break;
      }
      case "elite_advance": {
        d2.origin ?? (d2.origin = { homeworld: null, background: null, role: null, eliteAdvances: [] });
        ((_e = d2.origin).eliteAdvances ?? (_e.eliteAdvances = [])).push({ name: advance.name, ref: advance.ref, cost: advance.cost });
        break;
      }
      default:
        throw new Error(`unknown advance kind "${advance.kind}"`);
    }
    const { remaining } = xpSummary(doc);
    if (advance.cost > remaining) throw new Error(`insufficient XP: cost ${advance.cost}, remaining ${remaining}`);
    const entry = {
      name: purchasedName,
      cost: advance.cost,
      kind: advance.kind,
      ref: advance.ref,
      ...advance.rank !== void 0 && { rank: advance.rank },
      ...advance.matches !== void 0 && { matches: advance.matches },
      // every purchase carries a source note; an override says so loudly
      source: override ? `${source ?? "Advancement"} [manual override \u2014 prerequisites bypassed]` : source ?? "Advancement",
      date: today()
    };
    d2.xp ?? (d2.xp = { total: 0, ledger: [] });
    ((_f = d2.xp).ledger ?? (_f.ledger = [])).push(entry);
    if (advance.kind === "elite_advance") {
      const packEa = pack.eliteAdvances.find((e) => e.ref === advance.ref);
      for (const g of eliteGrants(packEa)) {
        try {
          applyGrantTo(d2, pack, g, `Elite Advance: ${advance.name}`);
        } catch {
          applyGrantTo(d2, pack, { kind: "note", text: g.raw ?? g.name }, `Elite Advance: ${advance.name}`);
        }
      }
    }
    return { doc: d2, entry };
  }
  var OR_SPLIT = /\s+or\s+/i;
  var PLACEHOLDER = /^(one|chosen|choose|any|pick)\b/i;
  function expandGrant(text) {
    const t = String(text ?? "").trim();
    const m = t.match(/^([^(]+?)\s*\(([^)]+)\)\s*$/);
    if (!m) {
      if (OR_SPLIT.test(t)) return { grants: [], choices: [{ key: t, options: t.split(OR_SPLIT).map((x) => x.trim()) }] };
      return { grants: t ? [t] : [], choices: [] };
    }
    const base = m[1].trim();
    const grants = [], choices = [];
    for (const seg of m[2].split(",").map((x) => x.trim().replace(/^and\s+/i, "")).filter(Boolean)) {
      if (PLACEHOLDER.test(seg)) {
        choices.push({ key: `${base} (${seg})`, options: null, base });
      } else if (OR_SPLIT.test(seg)) {
        choices.push({
          key: `${base} (${seg})`,
          base,
          options: seg.split(OR_SPLIT).map((o) => `${base} (${o.trim()})`)
        });
      } else {
        grants.push(`${base} (${seg})`);
      }
    }
    return { grants, choices };
  }
  function applyOrigin(doc, pack, { homeworldRef, backgroundRef, roleRef, choices = {}, specLists: specLists2 = [] } = {}) {
    var _a;
    const d2 = structuredClone(doc);
    const find = (list, r) => list.find((e) => e.ref === r) ?? null;
    const hw = homeworldRef ? find(pack.homeworlds, homeworldRef) : null;
    const bg = backgroundRef ? find(pack.backgrounds, backgroundRef) : null;
    const role = roleRef ? find(pack.roles, roleRef) : null;
    for (const [ref, hit, label] of [[homeworldRef, hw, "homeworld"], [backgroundRef, bg, "background"], [roleRef, role, "role"]]) {
      if (ref && !hit) throw new Error(`unknown ${label} ref "${ref}"`);
    }
    const choicesNeeded = [];
    d2.origin ?? (d2.origin = { homeworld: null, background: null, role: null, eliteAdvances: [] });
    d2.aptitudes ?? (d2.aptitudes = []);
    d2.xp ?? (d2.xp = { total: 0, ledger: [] });
    (_a = d2.xp).ledger ?? (_a.ledger = []);
    const ledgerGrant = (name, kind, memberLabel, ref) => {
      d2.xp.ledger.push({
        name,
        cost: 0,
        kind,
        grantKind: kind,
        ...ref && { ref },
        ...kind === "skill" && { rank: 1 },
        source: `Character creation: ${memberLabel}`,
        date: today()
      });
    };
    const grantAptitude = (name, source) => {
      if (!name) return;
      if (/\s+or\s+/i.test(name)) {
        const pick = choices[name];
        if (!pick) {
          choicesNeeded.push({ kind: "aptitude", options: name.split(/\s+or\s+/i), key: name, source });
          return;
        }
        name = pick;
      }
      if (d2.aptitudes.some((a) => norm2(entryName2(a)) === norm2(name))) {
        const key = `duplicate aptitude: ${name} (${source})`;
        const replacement = choices[key];
        if (replacement) {
          grantAptitude(replacement, source);
          return;
        }
        choicesNeeded.push({
          kind: "duplicate_aptitude",
          duplicate: name,
          source,
          key,
          options: pack.aptitudes.map((a) => a.name).filter((n) => !d2.aptitudes.some((h) => norm2(entryName2(h)) === norm2(n)))
        });
        return;
      }
      d2.aptitudes.push({ name, source });
    };
    const resolveGrant = (text, source, kind, applyFn) => {
      const { grants, choices: points } = expandGrant(text);
      for (const c of points) {
        const list = !c.options ? specListFor(specLists2, c.base) : null;
        const options = c.options ?? (list ? list.options.map((o) => `${c.base} (${o})`) : null);
        const pick = choices[c.key];
        if (!pick) {
          choicesNeeded.push({
            kind,
            options,
            key: c.key,
            source,
            ...!options || list?.open ? { writeIn: true, base: c.base } : {}
          });
          continue;
        }
        grants.push(options?.includes(pick) || c.options ? pick : `${c.base} (${pick})`);
      }
      for (const name of grants) applyFn(name);
    };
    const grantSkill = (g, memberLabel, source) => {
      var _a2, _b;
      const m = g.match(/^([^(]+?)\s*\(([^)]+)\)\s*$/);
      const canonical = canonicalSkillName(m ? m[1] : g);
      if (!canonical) {
        choicesNeeded.push({ kind: "unresolved_skill", grant: g, key: g, source });
        return;
      }
      if (SKILL_DEFS[canonical].specialist) {
        const spec = m ? m[2] : null;
        if (!spec) {
          choicesNeeded.push({ kind: "speciality", skill: canonical, key: g, source, writeIn: true, base: canonical, options: null });
          return;
        }
        const entry = (_a2 = d2.skills)[canonical] ?? (_a2[canonical] = { specialities: {} });
        entry.specialities ?? (entry.specialities = {});
        entry.specialities[spec] = { advances: Math.max(1, entry.specialities[spec]?.advances ?? 0) };
        ledgerGrant(`${canonical} (${spec})`, "skill", memberLabel);
      } else {
        const entry = (_b = d2.skills)[canonical] ?? (_b[canonical] = { advances: 0 });
        entry.advances = Math.max(1, entry.advances ?? 0);
        ledgerGrant(canonical, "skill", memberLabel);
      }
    };
    const grantTalent = (g, memberLabel, source) => {
      const m = g.match(/^([^(]+?)\s*\(([^)]+)\)\s*$/);
      const base = (m ? m[1] : g).trim();
      const packTalent = pack.talents.find((t) => norm2(t.name) === norm2(base));
      if (packTalent?.specialist && !m) {
        choicesNeeded.push({ kind: "talent_speciality", key: g, source, writeIn: true, base, options: null });
        return;
      }
      if (!(d2.talents ?? []).some((t) => norm2(entryName2(t)) === norm2(g))) {
        (d2.talents ?? (d2.talents = [])).push({ name: g, ...packTalent?.ref && { ref: packTalent.ref } });
        ledgerGrant(g, "talent", memberLabel, packTalent?.ref);
      }
    };
    if (hw) {
      d2.origin.homeworld = { name: hw.name, ref: hw.ref };
      grantAptitude(hw.aptitude, "homeworld");
      d2.fate = { max: hw.fateThreshold, current: hw.fateThreshold };
    }
    if (bg) {
      d2.origin.background = { name: bg.name, ref: bg.ref };
      grantAptitude(bg.startingAptitude, "background");
      d2.skills ?? (d2.skills = {});
      for (const grant of bg.skillsGranted) resolveGrant(grant, "background", "skill", (g) => grantSkill(g, bg.name, "background"));
      for (const grant of bg.talentsGranted) resolveGrant(grant, "background", "talent", (g) => grantTalent(g, bg.name, "background"));
    }
    if (role) {
      d2.origin.role = { name: role.name, ref: role.ref };
      for (const apt of role.roleAptitudes) grantAptitude(apt, "role");
      const pick = choices.roleTalent;
      if (role.roleTalentChoice?.length) {
        if (!pick) choicesNeeded.push({ kind: "talent", options: role.roleTalentChoice, key: "roleTalent", source: "role" });
        else grantTalent(pick, role.name, "role");
      }
    }
    if (!d2.xp.total) d2.xp.total = pack.startingXp;
    const choicePoints = [];
    const addPoints = (member, text, label) => {
      for (const c of expandGrant(text ?? "").choices) {
        const list = !c.options ? specListFor(specLists2, c.base) : null;
        const options = c.options ?? (list ? list.options.map((o) => `${c.base} (${o})`) : null);
        choicePoints.push({
          member,
          key: c.key,
          options,
          label,
          value: choices[c.key] ?? null,
          ...!options || list?.open ? { writeIn: true, base: c.base } : {}
        });
      }
    };
    if (hw) addPoints("homeworldRef", hw.aptitude, "home-world aptitude");
    if (bg) {
      addPoints("backgroundRef", bg.startingAptitude, "background aptitude");
      for (const g of bg.skillsGranted) addPoints("backgroundRef", g, "background skill");
      for (const g of bg.talentsGranted) addPoints("backgroundRef", g, "background talent");
    }
    if (role) {
      if (role.roleTalentChoice?.length) {
        choicePoints.push({
          member: "roleRef",
          key: "roleTalent",
          options: [...role.roleTalentChoice],
          label: "role talent",
          value: choices.roleTalent ?? null
        });
      }
      for (const a of role.roleAptitudes) addPoints("roleRef", a, "role aptitude");
    }
    return {
      doc: d2,
      woundsFormula: hw?.woundsFormula ?? null,
      fateThreshold: hw?.fateThreshold ?? null,
      emperorsBlessing: hw?.emperorsBlessing ?? null,
      characteristicModifiers: hw?.characteristicModifiers ?? {},
      choicesNeeded,
      choicePoints
    };
  }
  function skillAddress(doc, pack, e) {
    const m = String(e.name ?? "").match(/^(.*?)\s*\(([^)]*)\)\s*$/);
    const base = m ? m[1] : String(e.name ?? "");
    let speciality = m ? m[2].trim() : null;
    if (speciality && /^new speciality$/i.test(speciality)) speciality = null;
    const canonical = canonicalSkillName(base) ?? canonicalSkillName(pack.skills?.find((s) => s.ref === e.ref)?.name ?? "");
    if (!canonical) return null;
    const entry = skillEntryFor(doc, canonical);
    if (!SKILL_DEFS[canonical].specialist) return { label: canonical, got: entry?.advances ?? 0 };
    const specs = entry?.specialities ?? {};
    if (speciality) {
      const key = Object.keys(specs).find((k) => norm2(k) === norm2(speciality));
      return { label: `${canonical} (${speciality})`, got: (key ? specs[key]?.advances : 0) ?? 0 };
    }
    return { label: canonical, got: Math.max(0, ...Object.values(specs).map((v) => v?.advances ?? 0)) };
  }
  function expandAlternatives(name) {
    const m = name.match(/^(.*?)\s*\((.*)\)\s*$/);
    if (!m) {
      return name.split(" or ").map((s) => s.trim()).filter(Boolean);
    }
    const [, base, inner] = m;
    const options = inner.split(/\s+or\s+|,/).map((s) => s.trim()).filter(Boolean);
    if (!options.length) return [name];
    return options.map((o) => `${base} (${o})`);
  }
  function originGrantedTalents(doc, pack) {
    const granted = /* @__PURE__ */ new Set();
    const add = (n) => {
      for (const a of expandAlternatives(norm2(n))) {
        if (!a) continue;
        granted.add(a);
        granted.add(a.replace(/\s*\(.*$/, ""));
      }
    };
    const lookup = (list, member) => {
      if (!member) return null;
      const ref = member.ref, name = norm2(entryName2(member));
      return list.find((x) => ref && x.ref === ref || name && norm2(x.name) === name);
    };
    for (const g of lookup(pack.backgrounds, doc.origin?.background)?.talentsGranted ?? []) add(g);
    for (const g of lookup(pack.roles, doc.origin?.role)?.roleTalentChoice ?? []) add(g);
    for (const e of doc.origin?.eliteAdvances ?? []) add(entryName2(e));
    return granted;
  }
  function validateBuild(doc, pack) {
    const errors = [], warnings = [];
    const ledger = doc.xp?.ledger ?? [];
    const fullyTyped = ledger.length > 0 && ledger.every((e) => LEDGER_KINDS.includes(e.kind));
    const report2 = (msg) => (fullyTyped ? errors : warnings).push(msg);
    const { total, spent, remaining } = xpSummary(doc);
    if (remaining < 0) errors.push(`overspent: ledger total ${spent} exceeds earned XP ${total}`);
    const expChar = {}, expSkill = /* @__PURE__ */ new Map();
    for (const e of ledger) {
      if (e.kind === "characteristic" && e.ref) {
        const key = docCharKey(e.ref);
        expChar[key] = Math.max(expChar[key] ?? 0, e.rank ?? (expChar[key] ?? 0) + 1);
      }
      if (e.kind === "skill" && e.ref) {
        const addr = skillAddress(doc, pack, e);
        if (!addr) continue;
        const prev = expSkill.get(addr.label)?.exp ?? 0;
        expSkill.set(addr.label, { got: addr.got, exp: Math.max(prev, e.rank ?? prev + 1) });
      }
    }
    for (const [key, exp] of Object.entries(expChar)) {
      const got = doc.characteristics?.[key]?.advances ?? 0;
      if (got !== exp) report2(`characteristic ${key}: ledger implies ${exp} advances, doc has ${got}`);
    }
    for (const [label, { got, exp }] of expSkill) {
      if (got !== exp) report2(`skill ${label}: ledger implies ${exp} advances, doc has ${got}`);
    }
    for (const e of ledger) {
      if (e.kind !== "talent") continue;
      const held = (doc.talents ?? []).some((t) => norm2(entryName2(t)) === norm2(e.name));
      if (!held) report2(`ledger buys talent "${e.name}" but the doc does not hold it`);
    }
    const granted = originGrantedTalents(doc, pack);
    const bought = new Set(ledger.filter((e) => e.kind === "talent").map((e) => norm2(e.name)));
    for (const t of doc.talents ?? []) {
      const name = norm2(entryName2(t));
      const base = name.replace(/\s*\(.*\)$/, "");
      const inPack = pack.talents.some((p) => norm2(p.name) === base);
      if (inPack && !bought.has(name) && !granted.has(name) && !granted.has(base) && ledger.length) {
        warnings.push(`talent "${entryName2(t)}" held without a ledger purchase (origin grant or import)`);
      }
    }
    return { ok: errors.length === 0, errors, warnings };
  }
  var originEntryFor = (pack, list, member) => {
    if (!member) return null;
    const ref = typeof member === "object" ? member.ref : null;
    const name = norm2(entryName2(member));
    return pack[list].find((e) => ref && e.ref === ref || norm2(e.name) === name) ?? null;
  };
  var grantChoicesSatisfied = (text, satisfied, heldWithBase) => expandGrant(text).choices.every((c) => c.options ? c.options.some((o) => satisfied(o)) : heldWithBase(c.base));
  function validateCreation(doc, pack) {
    const findings = [];
    const origin = doc.origin ?? {};
    const hw = originEntryFor(pack, "homeworlds", origin.homeworld);
    const bg = originEntryFor(pack, "backgrounds", origin.background);
    const role = originEntryFor(pack, "roles", origin.role);
    for (const [member, entry, label] of [
      [origin.homeworld, hw, "home world"],
      [origin.background, bg, "background"],
      [origin.role, role, "role"]
    ]) {
      if (!member) findings.push(`${label} not selected`);
      else if (!entry) findings.push(`${label} "${entryName2(member)}" is not a pack entry`);
    }
    const talentHeld = (name) => (doc.talents ?? []).some((t) => norm2(entryName2(t)) === norm2(name));
    const aptitudeHeld = (name) => (doc.aptitudes ?? []).some((a) => norm2(entryName2(a)) === norm2(name));
    const skillTrained = (grant) => {
      const m = grant.match(/^([^(]+?)\s*\(([^)]+)\)\s*$/);
      const canonical = canonicalSkillName(m ? m[1] : grant);
      if (!canonical) return false;
      const s = skillEntryFor(doc, canonical);
      if (!s) return false;
      if (m) return (s.specialities?.[m[2]]?.advances ?? 0) >= 1;
      return (s.advances ?? 0) >= 1;
    };
    if (role?.roleTalentChoice?.length && !role.roleTalentChoice.some(talentHeld)) {
      findings.push(`role talent choice unresolved: ${role.roleTalentChoice.join(" or ")}`);
    }
    const talentWithBase = (base) => (doc.talents ?? []).some((t) => norm2(entryName2(t)).startsWith(norm2(base)) && /\(.+\)/.test(entryName2(t)));
    const skillWithBase = (base) => {
      const canonical = canonicalSkillName(base);
      const s = canonical ? skillEntryFor(doc, canonical) : null;
      return !!s && Object.values(s.specialities ?? {}).some((sv) => (sv.advances ?? 0) >= 1);
    };
    for (const [entry, kind] of [[hw?.aptitude, "home world aptitude"], [bg?.startingAptitude, "background aptitude"]]) {
      if (entry && !grantChoicesSatisfied(entry, aptitudeHeld, aptitudeHeld)) {
        findings.push(`${kind} choice unresolved: ${entry}`);
      }
    }
    for (const grant of bg?.skillsGranted ?? []) {
      if (!grantChoicesSatisfied(grant, skillTrained, skillWithBase)) {
        findings.push(`background skill choice unresolved: ${grant}`);
      }
    }
    for (const grant of bg?.talentsGranted ?? []) {
      if (!grantChoicesSatisfied(grant, talentHeld, talentWithBase)) {
        findings.push(`background talent choice unresolved: ${grant}`);
      }
    }
    const method = doc.extensions?.builder?.creation?.characteristics?.method ?? doc.extensions?.builder?.wizard?.characteristics?.method ?? null;
    const CHAR_KEYS = ["ws", "bs", "s", "t", "ag", "int", "per", "wp", "fel"];
    const ungenerated = CHAR_KEYS.filter((k) => {
      const c = doc.characteristics?.[k];
      return !((typeof c === "number" ? c : c?.base) > 0);
    });
    if (ungenerated.length) findings.push(`characteristics not yet generated: ${ungenerated.join(", ")}`);
    else if (method === "raw") {
      for (const k of CHAR_KEYS) {
        const base = doc.characteristics[k].base ?? doc.characteristics[k];
        if (base < 27 || base > 45) findings.push(`characteristic ${k} value ${base} is outside the RAW 27\u201345 range`);
      }
    }
    if (hw && !(doc.influence > 0)) findings.push("influence not generated");
    if (!(doc.wounds?.max > 0)) findings.push("wounds not rolled/set");
    if (!(doc.fate?.max > 0)) findings.push("fate not set");
    else if (hw && doc.fate.max < hw.fateThreshold) {
      findings.push(`fate max ${doc.fate.max} is below the ${hw.name} threshold ${hw.fateThreshold}`);
    }
    if (!doc.tarot?.card && !doc.tarot?.text && !doc.tarot?.effect) findings.push("divination not recorded");
    const eas = new Set((doc.origin?.eliteAdvances ?? []).map((e) => norm2(entryName2(e))));
    if (eas.has("psyker") && eas.has("untouchable")) {
      findings.push("invalid combination: the Psyker and Untouchable elite advances are mutually exclusive");
    }
    return findings;
  }
  function replayPurchases(doc, pack, entries) {
    var _a;
    let d2 = structuredClone(doc);
    const conflicts = [];
    for (const e of entries ?? []) {
      try {
        if ((e.cost ?? 0) === 0 && /^(Elite Advance: |Character creation|Divination \(Table 2-9)/.test(e.source ?? "")) continue;
        if ((e.cost ?? 0) === 0 && e.kind !== "elite_advance") {
          const grantKind = e.grantKind ?? (["talent", "skill", "psy_rating"].includes(e.kind) ? e.kind : "note");
          const grant = grantKind === "note" ? { kind: "note", text: e.name } : {
            kind: grantKind,
            name: e.name.replace(/\s*\([^)]*\)\s*$/, grantKind === "skill" && e.speciality ? "" : "$&").trim(),
            ...e.ref && { ref: e.ref },
            ...e.rank !== void 0 && { rank: e.rank },
            ...grantKind === "psy_rating" && { rating: e.rank ?? 1 },
            ...e.speciality && { speciality: e.speciality }
          };
          if (grant.kind === "skill") grant.name = String(e.name).replace(/\s*\([^)]*\)\s*$/, "");
          ({ doc: d2 } = applyGrant(d2, pack, grant, { source: e.source ?? "grant" }));
          continue;
        }
        const advance = reconstructAdvance(d2, pack, e);
        if (!advance) {
          if (e.kind === "talent" && !(d2.talents ?? []).some((t) => norm2(entryName2(t)) === norm2(e.name))) {
            (d2.talents ?? (d2.talents = [])).push({ name: e.name, ...e.ref && { ref: e.ref } });
          }
          ((_a = d2.xp).ledger ?? (_a.ledger = [])).push({ ...e });
          continue;
        }
        if (advance.prereqsMet === false) {
          conflicts.push(`"${e.name}" now fails prerequisites (${advance.prereqProblems.join("; ")}) \u2014 kept as bought`);
        }
        ({ doc: d2 } = applyAdvance(d2, pack, advance, { confirmed: true, source: e.source }));
      } catch (err) {
        conflicts.push(`"${e.name}" could not be re-applied: ${err.message}`);
      }
    }
    return { doc: d2, conflicts };
  }
  function reconstructAdvance(doc, pack, e) {
    switch (e.kind) {
      case "characteristic": {
        const packKey = Object.keys(pack.characteristicAptitudes).find((pk) => docCharKey(pk) === docCharKey(e.ref));
        if (!packKey) return null;
        const matches2 = aptitudeMatches(doc, pack.characteristicAptitudes[packKey]);
        return {
          kind: "characteristic",
          ref: docCharKey(e.ref),
          name: e.name,
          rank: e.rank,
          matches: matches2,
          cost: advanceCost(pack, { kind: "characteristic", matches: matches2, rank: e.rank }),
          prereqsMet: true,
          prereqProblems: []
        };
      }
      case "skill": {
        const skill = pack.skills.find((s) => s.ref === e.ref);
        if (!skill) return null;
        const matches2 = aptitudeMatches(doc, skill.aptitudes);
        const m = String(e.name).match(/\(([^)]+)\)\s*$/);
        return {
          kind: "skill",
          ref: e.ref,
          name: e.name,
          rank: e.rank,
          matches: matches2,
          speciality: skill.specialist ? e.speciality ?? m?.[1] ?? null : void 0,
          cost: advanceCost(pack, { kind: "skill", matches: matches2, rank: e.rank }),
          prereqsMet: true,
          prereqProblems: []
        };
      }
      case "talent": {
        const talent = pack.talents.find((t) => t.ref === e.ref) ?? pack.talents.find((t) => norm2(t.name) === norm2(String(e.name).replace(/\s*\(.*\)$/, "")));
        if (!talent) return null;
        const matches2 = aptitudeMatches(doc, talent.aptitudes);
        const { met, problems } = checkPrerequisites(doc, talent.prerequisites);
        return {
          kind: "talent",
          ref: talent.ref,
          name: e.name,
          tier: talent.tier,
          matches: matches2,
          cost: advanceCost(pack, { kind: "talent", matches: matches2, tier: talent.tier }),
          prereqsMet: met,
          prereqProblems: problems
        };
      }
      case "psy_rating":
        return {
          kind: "psy_rating",
          ref: "psy.rating",
          name: e.name,
          rank: e.rank,
          matches: 0,
          cost: advanceCost(pack, { kind: "psy_rating", rank: e.rank }),
          prereqsMet: true,
          prereqProblems: []
        };
      case "elite_advance": {
        const ea = pack.eliteAdvances.find((x) => x.ref === e.ref);
        if (!ea) return null;
        const { met, problems } = checkPrerequisites(
          doc,
          typeof ea.prerequisites === "string" ? [ea.prerequisites] : ea.prerequisites
        );
        return {
          kind: "elite_advance",
          ref: ea.ref,
          name: ea.name,
          matches: 0,
          cost: ea.xpCost,
          prereqsMet: met,
          prereqProblems: problems
        };
      }
      default:
        return null;
    }
  }

  // api/lib/ship-build.mjs
  var noDice = () => {
    throw new Error("A ship_build rule cannot roll dice");
  };
  var BASE_STATS = ["speed", "manoeuvrability", "detection", "armour", "turrets", "integrity"];
  function indexShipRules(registry) {
    const one2 = (checkpoint) => {
      const bound = /* @__PURE__ */ new Map();
      const unbound = [];
      for (const e of registry.at(checkpoint)) {
        if (e.ref) {
          if (!bound.has(e.ref)) bound.set(e.ref, []);
          bound.get(e.ref).push(e);
        } else unbound.push(e);
      }
      return { bound, unbound };
    };
    const c = one2(CHECKPOINTS.SHIP_COMPONENTS);
    const params = /* @__PURE__ */ new Map();
    for (const cp of Object.values(CHECKPOINTS)) if (/^(ship_build|ship_change|upkeep)\./.test(cp)) {
      for (const e of registry.at(cp)) if (e.ref && e.params && !params.has(e.ref)) params.set(e.ref, e);
    }
    return {
      params,
      bound: c.bound,
      unbound: c.unbound,
      modifiers: one2(CHECKPOINTS.SHIP_MODIFIERS),
      validate: one2(CHECKPOINTS.SHIP_VALIDATE),
      hull: one2(CHECKPOINTS.SHIP_HULL),
      derived: one2(CHECKPOINTS.SHIP_DERIVED),
      base: one2(CHECKPOINTS.SHIP_BASE)
    };
  }
  var refsOf = (holder) => new Set([holder.refs ?? []].flat());
  function byRef(holders) {
    const out = /* @__PURE__ */ new Map();
    for (const holder of holders) for (const ref of refsOf(holder)) {
      if (!out.has(ref)) out.set(ref, []);
      out.get(ref).push(holder);
    }
    return out;
  }
  var isSpent = (work) => !!work && work.n >= work.max;
  function addFinding(list, work, finding) {
    if (isSpent(work)) return false;
    if (work) work.n += 1;
    list.push(finding);
    return true;
  }
  var isPlace = (index) => Number.isSafeInteger(index) && index >= 0;
  var brief = (name, most = 80) => String(name).length > most ? `${String(name).slice(0, most)}\u2026` : name;
  var carriedRefs = (ship) => [...new Set([...ship.parts ?? [], ...ship.modifierSources ?? []].flatMap((p) => p.refs ?? []))];
  function runCarried(one2, ship, ctx) {
    const list = [...one2.unbound, ...new Set(carriedRefs(ship).flatMap((ref) => one2.bound.get(ref) ?? []))];
    list.sort((a, b) => a.priority - b.priority || a._seq - b._seq);
    runEffects(list, ctx);
  }
  function shipFacts(registry, ship, { index = null, system = "rt1", work = null } = {}) {
    const idx = (index ?? indexShipRules(registry)).hull;
    const ctx = new RollContext({ rng: noDice, ship, system, work, part: null, shipFactsOut: emptyShipFacts() });
    runEffects(idx.unbound, ctx);
    for (const [ref, [holder]] of byRef([...ship.parts ?? [], ...ship.modifierSources ?? []])) {
      const effects = idx.bound.get(ref);
      if (!effects) continue;
      ctx.part = holder;
      runEffects(effects, ctx);
    }
    const facts = ctx.shipFactsOut;
    facts.toggles = ctx.togglesSeen ?? [];
    return facts;
  }
  function mergeToggles(...lists) {
    const out = [];
    for (const t of lists.flat()) if (t && !out.some((x) => x.label === t.label)) out.push(t);
    return out;
  }
  var MISSING = /* @__PURE__ */ Symbol("missing keyword parameter");
  function bindParams(eff, part) {
    const given = part?.params?.[eff.ref];
    const out = {};
    for (const [i, p] of eff.params.entries()) {
      const v = Array.isArray(given) ? given[i] : given?.[p.name];
      if (typeof v === "number") out[p.name] = v;
      else if (p.default !== null && p.default !== void 0) out[p.name] = p.default;
      else return MISSING;
    }
    return out;
  }
  function runEffects(effects, ctx) {
    const { work } = ctx;
    for (const eff of effects) {
      if (isSpent(work)) return;
      if (work) work.n += 1;
      ctx.params = eff.params ? bindParams(eff, ctx.part) : null;
      if (ctx.params === MISSING) continue;
      ctx.pendingCircumstance = null;
      if (eff.when && !eff.when(ctx)) continue;
      eff.apply(ctx);
      ctx.pendingCircumstance = null;
      ctx.log.push({ checkpoint: eff.checkpoint, effect: eff.id, part: ctx.part?.name ?? null });
    }
  }
  function fold(base, contributions, onlyWorking) {
    const s = { ...base };
    const counted = contributions.filter((c) => !c.conditional && (c.active || !onlyWorking));
    const provided = {};
    for (const c of counted) if ("set" in c) provided[c.stat] = Math.max(provided[c.stat] ?? -Infinity, c.set);
    Object.assign(s, provided);
    for (const c of counted) if ("delta" in c && s[c.stat] !== null && s[c.stat] !== void 0) s[c.stat] += c.delta;
    Object.defineProperty(s, "_counted", { value: counted, enumerable: false });
    return s;
  }
  var MODIFIER_META = ["group", "arc", "min", "action", "gate", "toggle", "trigger", "receivers", "component", "range", "duration", "against", "shown"];
  var isSituational = (m) => !!(m.action || m.gate || m.toggle || m.trigger || m.receivers || m.against || m.component || m.shown || m.typed && (m.typed.when || m.typed.for.kind !== "ship" || m.typed.target.kind !== "stat" || m.typed.dice || m.typed.per));
  function moraleDamage(base, mods = []) {
    const b = Math.max(0, Number(base) || 0);
    const sum = mods.reduce((a, m) => a + (Number(m.delta) || 0), 0);
    const mins = mods.map((m) => m.min).filter((x) => typeof x === "number");
    const floor = mins.length ? Math.min(b, Math.max(...mins)) : 0;
    return Math.max(b + sum, floor, 0);
  }
  function typedFields(typed, ship, seen) {
    if (!typed.when) return { typed };
    const state = { circumstances: ship.circumstances ?? ship.situations ?? [], toggles: ship.toggles ?? {}, damaged: ship.damaged ?? [] };
    (function walk(c) {
      for (const x of c.all ?? c.any ?? (c.not ? [c.not] : [])) walk(x);
      if (c.toggle && !seen.some((t) => t.label === c.label)) seen.push({ label: c.label, id: c.toggle, default: !!c.default, value: evalCondition(c, state), rule: null });
    })(typed.when);
    return { typed, active: evalCondition(typed.when, state) };
  }
  var isComponentSource = (src) => !!(src.uid || src.fromComponent || src.kind === "component");
  function sourceParts(ship) {
    const plain = (name) => String(name ?? "").replace(/^component:/i, "").trim().toLowerCase();
    const sources = (ship.modifierSources ?? []).filter(isComponentSource);
    const byNameToo = sources.some((src) => !src.uid);
    const byUid = /* @__PURE__ */ new Map(), byName2 = /* @__PURE__ */ new Map(), out = /* @__PURE__ */ new Map(), nth = /* @__PURE__ */ new Map();
    for (const p of ship.parts ?? []) {
      if (p.uid && !byUid.has(p.uid)) byUid.set(p.uid, p);
      if (p.isHull || !byNameToo) continue;
      const name = plain(p.name);
      if (!byName2.has(name)) byName2.set(name, []);
      byName2.get(name).push(p);
    }
    for (const src of sources) {
      if (!byNameToo) {
        if (byUid.has(src.uid)) out.set(src, byUid.get(src.uid));
        continue;
      }
      const key = JSON.stringify([plain(src.name), src.refs ?? [], src.text ?? null]);
      const n = nth.get(key) ?? 0;
      nth.set(key, n + 1);
      const part = src.uid ? byUid.get(src.uid) : byName2.get(plain(src.name))?.[n];
      if (part) out.set(src, part);
    }
    return out;
  }
  function shipModifiers(registry, ship, { index = null, system = "rt1", work = null } = {}) {
    const idx = (index ?? indexShipRules(registry)).modifiers;
    const policy = policyFor(system).ship;
    const list = [];
    const facts = ship.facts ?? shipFacts(registry, ship, { index, system, work });
    const seen = [];
    const from = sourceParts(ship);
    for (const src of ship.modifierSources ?? []) {
      const ctx = new RollContext({ rng: noDice, ship, system, work, part: src, declaredModifiers: [], facts, togglesSeen: seen });
      runEffects(idx.unbound, ctx);
      for (const ref of refsOf(src)) runEffects(idx.bound.get(ref) ?? [], ctx);
      const items = ctx.declaredModifiers;
      const uid = from.get(src)?.uid;
      const entry = (text, its) => ({
        text,
        parsed: its.map((x) => ({
          stat: x.target,
          delta: x.delta,
          core: x.core,
          ...x.set !== null ? { set: x.set } : {},
          ...Object.fromEntries(MODIFIER_META.filter((k) => x[k] !== void 0 && x[k] !== null).map((k) => [k, x[k]])),
          ...uid ? { uid } : {},
          ...x.note ? { note: true } : {},
          ...x.typed ? typedFields(x.typed, ship, seen) : {}
        })),
        source: src.name,
        kind: src.kind,
        fromComponent: !!src.fromComponent
      });
      if (src.firstOnly) list.push(entry(src.text ?? null, items));
      else {
        for (const x of items) {
          const last = list[list.length - 1];
          if (last && last._src === src && last.text === x.text) last.parsed.push(entry(null, [x]).parsed[0]);
          else list.push(Object.assign(entry(x.text, [x]), { _src: src }));
        }
      }
    }
    const tally = {};
    const powerAdjustments = [];
    for (const m of list) {
      const src = m._src ?? m;
      for (const p of m.parsed) {
        if (policy && policy.countsInTally(ship, src) && p.core && p.set === void 0 && !isSituational(p)) {
          const key = p.arc ? `${p.core}_${p.arc}` : p.core;
          tally[key] = (tally[key] ?? 0) + p.delta;
        }
        if (policy && policy.adjustsPower(src, { target: p.stat })) powerAdjustments.push({ source: String(m.source).split(": ").slice(1).join(": ") || m.source, delta: p.delta, text: m.text });
      }
      delete m._src;
    }
    return { modifiers: list, tally, powerAdjustments, facts, toggles: mergeToggles(facts.toggles, seen) };
  }
  function shipFindings(registry, ship, { index = null, system = "rt1", facts = null, work = null } = {}) {
    const all = index ?? indexShipRules(registry);
    const idx = all.validate;
    const own2 = !ship.facts && !facts;
    const f = facts ?? ship.facts ?? shipFacts(registry, ship, { index: all, system, work });
    const ctx = new RollContext({ rng: noDice, ship, system, work, part: null, findings: [], facts: f });
    (ship.parts ?? []).forEach((part, i) => {
      ctx.part = { ...part, index: isPlace(part.index) ? part.index : i };
      for (const ref of refsOf(part)) runEffects(idx.bound.get(ref) ?? [], ctx);
    });
    ctx.part = null;
    runEffects(idx.unbound, ctx);
    if (own2) ctx.findings.push(...builtInFindings(ship, f, work));
    const told = /* @__PURE__ */ new Map();
    for (const p of [...ship.parts ?? [], ...ship.modifierSources ?? []]) for (const ref of refsOf(p)) {
      const eff = all.params?.get(ref);
      if (!eff || told.get(ref)?.has(p.name) || bindParams(eff, p) !== MISSING) continue;
      if (!told.has(ref)) told.set(ref, /* @__PURE__ */ new Set());
      told.get(ref).add(p.name);
      const keyword = eff.keyword ? brief(eff.keyword, 200) : null;
      const missing = eff.params.filter((x) => x.default === null).map((x) => x.name).join(", ");
      if (!addFinding(ctx.findings, work, {
        kind: "keyword_parameter",
        message: `${brief(eff.keyword ?? eff.name)}: needs a value for ${brief(missing)}; ${brief(p.name ?? "this part")} gives none, so the rule was skipped.`,
        value: null,
        expected: null,
        field: keyword,
        source: keyword,
        part: p.name ?? null,
        partIndex: isPlace(p.index) ? p.index : null,
        rule: brief(eff.name, 240)
      })) return ctx.findings;
    }
    return ctx.findings;
  }
  var MAX_LISTED = 10;
  function builtInFindings(ship, facts, work = null) {
    const out = [], byRecord = /* @__PURE__ */ new Map();
    if (!facts?.builtIns?.length) return out;
    for (const p of ship.parts ?? []) {
      if (p.isHull) continue;
      if (!byRecord.has(p.ref)) byRecord.set(p.ref, []);
      byRecord.get(p.ref).push(p);
    }
    const addTo = (finding) => addFinding(out, work, finding);
    const disabled = (p) => p.working === false || !!p.disabled || ["unpowered", "damaged", "destroyed"].includes(String(p.state ?? "").toLowerCase());
    for (const b of facts.builtIns) {
      if (isSpent(work)) return out;
      const mine = byRecord.get(b.ref) ?? [], at = b.at ?? [];
      if (work) work.n += 1 + mine.length + at.length;
      const working = mine.filter((p) => !disabled(p)).length;
      const label = brief(b.name ?? mine[0]?.name ?? b.ref, 200);
      const who = b.source ? brief(String(b.source).replace(/^Special rule: /, "")) : "Built in";
      if (working < b.count) {
        addTo({
          kind: "built_in",
          message: `${who}: the hull comes with ${b.count} \xD7 ${label}${b.power != null ? ` (${b.power} Power each)` : ""}; this ship has ${working} working.`,
          value: working,
          expected: b.count,
          field: label,
          source: null,
          part: null,
          partIndex: null,
          rule: b.rule ? brief(b.rule, 240) : null
        });
      }
      if (at.length) {
        const slots = new Set(at);
        const wrong = mine.filter((p) => !slots.has(String(p.location ?? "").toLowerCase()));
        const listed = (list, separator) => [
          ...list.slice(0, MAX_LISTED).map((x) => brief(x)),
          ...list.length > MAX_LISTED ? [`and ${list.length - MAX_LISTED} more`] : []
        ].join(separator);
        const places = (none) => listed(wrong.map((p) => p.location || none), ", ");
        if (wrong.length) addTo({
          kind: "built_in",
          message: `${who}: ${label} belongs in the ${listed(at, " / ")} slot${at.length > 1 ? "s" : ""}; fitted at ${places("\u2014")}.`,
          value: places(""),
          expected: listed(at, ","),
          field: `${label} slot`,
          source: null,
          part: null,
          partIndex: null,
          rule: b.rule ? brief(b.rule, 240) : null
        });
      }
    }
    return out;
  }
  function shipTotals(ship, powerAdjustments = [], facts = null) {
    let usedS = 0, usedP = 0, gen = 0, unknown = 0, idle = 0;
    const adjustments = [];
    const mods = (facts ?? ship.facts)?.componentModifiers ?? [];
    (ship.loadout ?? []).forEach((c, i) => {
      if (c.isHull || c.option) return;
      const add = { power_generated: 0, power: 0, space: 0 };
      for (const m of mods) {
        if (!(m.field in add)) continue;
        const hit = m.by === "ref" ? c.ref === m.sel : String(c.type ?? c.role ?? "").toLowerCase() === String(m.sel).toLowerCase();
        if (!hit) continue;
        if (m.field === "power_generated" && c.powerGenerated == null) continue;
        if (m.field === "power" && (c.powerGenerated != null || c.power == null)) continue;
        add[m.field] += Number(m.value) || 0;
        adjustments.push({ index: i, field: m.field, delta: Number(m.value) || 0, source: m.source, rule: m.rule, text: m.text ?? null });
      }
      if (c.powerGenerated != null) gen += c.powerGenerated + add.power_generated;
      else if (c.power != null) usedP += c.power + add.power;
      if (c.space != null) usedS += c.space + add.space;
      if (c.space == null && c.power == null && c.powerGenerated == null) unknown += 1;
      if (c.drawsPower === false && c.power != null) idle += c.power;
    });
    let total = ship.powerTotal != null ? ship.powerTotal : (gen || ship.powerTotalPrinted) ?? null;
    if (total != null && powerAdjustments.length) total += powerAdjustments.reduce((a, x) => a + x.delta, 0);
    return {
      space_used: usedS,
      power_used: usedP,
      power_total: total,
      space_remaining: ship.spaceTotal != null ? ship.spaceTotal - usedS : null,
      power_remaining: total != null ? total - usedP : null,
      components_without_values: unknown,
      power_idle: idle,
      ...adjustments.length ? { component_adjustments: adjustments } : {}
    };
  }
  function buildShip(registry, ship, { index = null, system = "rt1", conditional = false, work = null } = {}) {
    const idx = index ?? indexShipRules(registry);
    const facts = ship.facts ?? shipFacts(registry, ship, { index: idx, system, work });
    const seen = [...facts.toggles ?? []];
    const stats = ship.hull?.stats ?? null;
    const base = { shields: null, morale: null, population: null };
    for (const k of BASE_STATS) base[k] = stats && typeof stats[k] === "number" ? stats[k] : null;
    const ctx = new RollContext({
      rng: noDice,
      ship,
      system,
      work,
      shipStats: base,
      shipContributions: [],
      shipFolded: false,
      part: null,
      collectConditional: conditional,
      facts,
      togglesSeen: seen
    });
    runCarried(idx.base, ship, ctx);
    for (const c of ctx.shipContributions.splice(0)) {
      if ("set" in c) base[c.stat] = c.set;
      else if (base[c.stat] !== null) base[c.stat] += c.delta;
    }
    for (const part of ship.parts ?? []) {
      ctx.part = part;
      runEffects(idx.unbound, ctx);
      for (const ref of refsOf(part)) runEffects(idx.bound.get(ref) ?? [], ctx);
    }
    ctx.part = null;
    ctx.collectConditional = false;
    const contributions = ctx.shipContributions;
    const derived = (line) => {
      const d2 = new RollContext({
        rng: noDice,
        ship,
        system,
        work,
        shipStats: { ...line },
        shipContributions: [],
        shipFolded: true,
        part: null,
        shipCounted: line._counted ?? [],
        facts,
        togglesSeen: seen
      });
      runCarried(idx.derived, ship, d2);
      return d2.shipStats;
    };
    const out = {
      base,
      nominal: derived(fold(base, contributions, false)),
      current: derived(fold(base, contributions, true)),
      contributions,
      log: ctx.log
    };
    const withFacts = ship.facts ? ship : { ...ship, facts };
    if (ship.modifierSources) Object.assign(out, shipModifiers(registry, withFacts, { index: idx, system, work }));
    if (ship.loadout) out.totals = shipTotals(ship, out.powerAdjustments ?? [], facts);
    out.findings = shipFindings(registry, ship, { index: idx, system, work, facts: ship.facts ? null : facts });
    if (!ship.facts) out.findings.push(...builtInFindings(ship, facts, work));
    if (isSpent(work)) out.findings.push({ kind: "work_limit", limit: work.max });
    out.facts = facts;
    out.toggles = mergeToggles(seen, out.toggles ?? []);
    return out;
  }

  // api/lib/dsl/docs.mjs
  var DSL_DOCS = {
    structure: {
      template: `dsl 3                             // version pragma (dsl 1/2 text is rejected \u2014 tools/migrate-dsl.mjs upgrades it)
package "dh2.core.example" {      // optional, one per file \u2014 provenance for every rule in it
  system "dh2"                    // rule system id
  source "Dark Heresy 2e Core Rulebook"
}

<kind> "<name>" [tier N] {
  meta { page <N> [ref "\u2026"] }     // optional \u2014 rule provenance (book page / cross-ref); also phase "\u2026", always
  on <PIPELINE.>CHECKPOINT        // required \u2014 where the rule fires (bare = attack pipeline)
  priority <N>                    // optional \u2014 order within a checkpoint (default 0)
  replaces "<pkg>/<rule-id>"      // optional \u2014 layered override: drop the named rule
  [when <predicate>] then <action> [; <action> ...]   // one or more branches
  [when <predicate>] then <action> [; <action> ...]
}`,
      kinds: [
        { name: "quality", note: 'A weapon quality. Usually gated on has_quality("\u2026").' },
        { name: "talent", note: 'A character talent (bought with XP). Usually gated on has_talent("\u2026").' },
        { name: "trait", note: 'A DH2.0 trait \u2014 innate ability, like a talent but not purchasable with XP. Usually gated on has_trait("\u2026").' },
        { name: "circumstance", note: 'An environmental/situational modifier (Darkness, Haywire Field). Gated on has_circumstance("\u2026").' },
        { name: "condition", note: 'An active state on the character (On Fire, Stunned, Aiming). Gated on has_condition("\u2026").' },
        { name: "configuration", note: 'A per-character toggle for a shot/turn (Maximal, grip). Gated on configuration("\u2026").' },
        { name: "mechanic", note: "A base weapon/system mechanic (Jam, craftsmanship tiers)." },
        { name: "miscellaneous", note: "A generic/custom rule with no particular source semantics." },
        { name: "component", note: 'ship_build: what a voidship component (or upgrade, history) does. Bound to its parts by meta { ref "\u2026" }.' },
        { name: "hull", note: `ship_build: a hull's special rules. Bound to the hull part by meta { ref "\u2026" }.` },
        { name: "ship", note: "ship_build: a rule for the whole ship (base values, house rules on the folded line)." }
      ],
      notes: [
        "The kind is a label/grouping; it does not change execution. Gate a rule with the matching function: talent\u2192has_talent, trait\u2192has_trait, condition\u2192has_condition, quality\u2192has_quality. (The v1 kind aliases status/generic/rule were removed in dsl 3.)",
        'Name matching is spelling-blind: case, spaces, underscores, and hyphens are ignored on both sides, so has_quality("razor_sharp"), has_quality("RazorSharp"), and has_quality("Razor Sharp") all match a weapon carrying any of those spellings (prefix semantics unchanged \u2014 "Proven" still matches "Proven (3)"). The same applies to action names ("swift_attack" \u2261 "Swift Attack").',
        "Character inputs to an attack: talents[], traits[], statuses[] (and the weapon's qualities[]).",
        "priority: lower runs first within a checkpoint. Convention \u2014 injectors 0\u201349, additive bonuses 50\u201399, cancellers/clamps 100+.",
        "tier N is optional metadata (e.g. talent tier); it does not affect execution.",
        "Comments run from // or # to end of line.",
        'Provenance (Stage 0): a file may open with a `dsl 2` pragma and one `package "name" { system "\u2026" source "\u2026" }` block; rules may carry `meta { page N }`. Compiled effects then expose page/package/system/sourceBook and a stable qualifiedId ("pkg/rule-id").',
        'Pipelines (Phase 3): `on` takes `pipeline.CHECKPOINT`. A bare checkpoint is the default `attack` pipeline; the generic-test pipeline is `test.MODIFIERS` / `test.POST_ROLL` (behind /api/test \u2014 gate on test_name); the Focus Power pipeline is `power.MODIFIERS` / `power.POST_ROLL` / `power.PHENOMENA` / `power.PERILS` / `power.EFFECT` (behind /api/power \u2014 gate on is_power("\u2026"), psyker_class, is_pushing, is_doubles).',
        "Layered overrides (Phase 3): `replaces \"<package>/<rule-id>\"` drops the named rule's effects entirely when this rule's layer (custom rules) is active \u2014 the static, id-based successor to the runtime `suppress` (which remains for same-layer overrides like Overheats\u2192Jam).",
        'Levelled entries (Stage 1): qualities/talents/traits are canonically { name, level } objects internally; strings like "Proven (3)" or "Vengeful 9" are accepted at the API boundary and parsed once. Both forms work everywhere (has_quality, quality_level, bump_quality, \u2026).',
        'A rule may have several "when \u2026 then \u2026" branches; each is evaluated independently (compiles to its own effect, in order). A branch with no "when" is unconditional. Use this for stepped effects \u2014 e.g. Accurate adds one die at DoS\u22653 and a second only at DoS\u22655.',
        'Action declarations: action "Name" { type <Type> [attack] [subtype <name>] [granted] [meta { page N }] [input component, target, weapon, number] [test "Skill" <expr> [with stat("\u2026")] [opposed "Skill" [with stat("\u2026")]]] [success then \u2026] [per degree then \u2026] [failure then \u2026] }. Only `type` is required. Types depend on the package\'s system (without one: rt1 for rules sent to /api/ship, dh2 elsewhere): Half, Full, Reaction, Free; rt1 and rt2 add Manoeuvre, Shooting, Extended. The later of two declarations with the same name in a rule set wins.',
        "Effects in a roll_table row or an action's outcome lists are checked when the rules load, like a rule's: an unknown fact, function, slot or flag is an error, and `modify` and `note` are refused there.",
        'meta { phase "PLAY" always }: a rule bound to a component runs in play even while that component does not work. The compiled effect carries `always: true`.',
        'Within a branch, several actions may be separated by ";". Multiple rules may share a file/snippet.'
      ]
    },
    // Ordered by the sequence in which they fire during an attack.
    checkpoints: [
      { name: "MODIFIERS", group: "To-hit test", summary: "Accumulate to-hit modifiers before the d100 is rolled. Modifiers are summed and capped at \xB160.", use: "Attack bonuses/penalties (talents, off-hand, custom buffs)." },
      { name: "POST_ROLL", group: "To-hit test", summary: "Immediately after the d100, once roll / success / DoS / DoF are known, before hits are counted.", use: "Jams, overheats; emit narrative effects or fail (cancel) the attack." },
      { name: "ON_MISS", group: "To-hit test", summary: "After a missed attack. A rule sets a base scatter distance (set scatter = \u2026) and may alter it (set scatter += \u2026); the engine rolls the 1d10 direction.", use: "Blast (X) scatter on a miss (p.230)." },
      { name: "HIT_COUNT_MULT", group: "Hit count", summary: "Multiply the number of extra hits \u2014 runs BEFORE the weapon Rate-of-Fire cap.", use: "Storm (doubles extra hits)." },
      { name: "HIT_COUNT_BONUS", group: "Hit count", summary: "Add flat extra hits \u2014 runs AFTER the Rate-of-Fire cap.", use: "Twin-Linked (+1 hit at DoS \u2265 2)." },
      { name: "PENETRATION", group: "Per hit", summary: "Adjust the hit's armour penetration, before damage is rolled.", use: "Razor Sharp / Melta (double penetration)." },
      { name: "DAMAGE_POOL", group: "Per hit", summary: "Shape the damage dice pool before it is rolled (extra dice, keep-highest).", use: "Tearing (extra die, keep highest)." },
      { name: "DIE_ADJUST", group: "Per hit", summary: "After dice are rolled: per-die transforms and the Righteous Fury threshold.", use: "Proven (floor_die), Primitive (cap_die), Vengeful (rf_threshold)." },
      { name: "DAMAGE_MODS", group: "Per hit", summary: "Add flat or bonus-dice modifiers to the damage total.", use: "Accurate (+1d10 by DoS), flat blessings." },
      { name: "ON_HIT", group: "Per hit", summary: "After a hit's damage and soak. Declare target tests (require_test) or statuses (apply_status); auto-resolved when the toggle is on and target stats are supplied.", use: "Concussive (Toughness test \u2192 Stunned/Prone), Crippling (Crippled)." },
      { name: "PARRY", group: "Defensive reaction", summary: "Modifiers for a Parry (a WS test made to negate an incoming melee attack). Runs in the Parry flow and in Engagement (parry evasion).", use: "Balanced (+10), Defensive (+15), Unbalanced (\u221210), Unwieldy (cannot_parry)." },
      { name: "POST_PARRY", group: "Defensive reaction", summary: "After the Parry test, once its success is known. The opposing (attacking) weapon's qualities are readable via opposing_has_quality().", use: "Power Field (roll to destroy the attacker's weapon on a successful parry)." },
      { name: "EVASION", group: "Defensive reaction", summary: "Modifiers for a Dodge (Agility) evasion test in an Engagement (POST /api/resolve).", use: "Dodge bonuses from defender talents/conditions." },
      { name: "test.MODIFIERS", group: "Generic test pipeline", summary: "Accumulate modifiers before a GENERIC characteristic/skill test (the test.* pipeline behind /api/test). Gate on test_name, talents, conditions, circumstances.", use: "Test-affecting talents (e.g. Resistance), condition penalties on any test." },
      { name: "test.POST_ROLL", group: "Generic test pipeline", summary: "After a generic test resolves (roll/success/DoS known). May emit narrative effects or fail the result.", use: "Narrative riders on generic tests." },
      { name: "upkeep.ROUND_START", group: "Upkeep pipeline", summary: "Start of the round, for ships in play. A ship encounter's tick (/api/encounter/tick) is one round: ROUND_END, TURN_END, the countdown (durations, counters), ROUND_START, TURN_START, each for every ship. The tick of a character encounter has no such phase.", use: "Effects that repeat each round on a ship (a fire that spreads)." },
      { name: "upkeep.TURN_START", group: "Upkeep pipeline", summary: "Start of an actor's turn (for a ship, the last step of the encounter's tick), run against the EncounterState (Phase 4). Rules read the actor's active conditions and declare damage/tests; the engine owns duration/decay/cooldown mechanics.", use: "On Fire (declare damage 1d10 per round)." },
      { name: "upkeep.TURN_END", group: "Upkeep pipeline", summary: "End of an actor's turn; for a ship, the step of the encounter's tick after ROUND_END. The Recharge cooldown clears here (mechanism).", use: "Toxified (Toughness test \u2192 1d10 damage on failure)." },
      { name: "upkeep.ROUND_END", group: "Upkeep pipeline", summary: "End of the round; the first step of a ship encounter's tick, whose countdown comes after TURN_END. Durations tick down and expire; severities with `decay` reduce (Haywire Field) \u2014 engine mechanism.", use: "Round-scale condition riders." },
      { name: "power.MODIFIERS", group: "Power pipeline", summary: "Before the Focus Power d100 (Phase 6, /api/power). The engine has already applied the \xB110-per-point psy-strength modifier and the power's difficulty; rules add modifiers or bonus rating (`set effective_psy_rating += \u2026`).", use: "Warp Conduit (+1d5 rating when pushing with Fate), situational Focus Power bonuses." },
      { name: "power.POST_ROLL", group: "Power pipeline", summary: "The Focus Power roll is known (roll/success/DoS, is_doubles) and the Phenomena decision is made (doubles, or anything but doubles when pushing). Rules may `flag phenomena` / `flag no_phenomena` and add `set phenomena_roll += \u2026`.", use: "Class modifiers (unbound +10), sustaining, Warp Lock (cancel + 1d5 to the Head)." },
      { name: "power.PHENOMENA", group: "Power pipeline", summary: "After the Table 6\u20132 roll (phenomena_roll). `flag reroll_phenomena` rolls again and keeps the lower; 75+ chains into Perils.", use: "Favoured by the Warp." },
      { name: "power.PERILS", group: "Power pipeline", summary: "After the Table 6\u20133 Perils of the Warp roll (perils_roll).", use: "Narrative riders on a Perils result." },
      { name: "ship_build.HULL", group: "Ship build pipeline", summary: "First (R1, 2026-12-22): the declarations phase. Unbound HULL rules once, then the rules bound to each distinct ref the ship carries (parts and modifier sources), once. `declare builtin | counts_as | component_modifier | action | action_modifier` declare ship FACTS (shipFacts()) that every later phase reads: built-in components (with an automatic VALIDATE check), hull-class grants (class_granted), changes to other components' Power/Space (shipTotals), ship actions and their bonuses (/api/ship/action). toggle() registers the switches a rule reads. Rules bound by meta { ref } run only on ships that carry the ref \u2014 at every ship_build checkpoint.", use: "Cargo Hauler (two Main Cargo Holds built in), Battlecruiser (counts as a cruiser), Fiery Temperament (+2 Power from the Plasma Drive), Easy to Repair (+2 Hull Integrity on Extended Repairs)." },
      { name: "ship_build.BASE", group: "Ship build pipeline", summary: "Once per voidship, before its parts: base values every vessel has (`set morale = 100`). lib/ship-build.mjs (buildShip) runs the pipeline; it rolls no dice.", use: "Morale and Crew Population start at 100 (RT)." },
      { name: "ship_build.COMPONENTS", group: "Ship build pipeline", summary: "Once per part (hull, component, upgrade, history) with the component scope bound (component.working, component.craftsmanship, component.variable, component.location). Only the rules whose meta { ref } the part carries run (plus rules with no ref). `set <stat> += n` contributes; `set <stat> = n` provides a value, the highest provided wins.", use: "Mark-201.b Auger Array (+5 Detection), Field Bracing (+2 Integrity per Power, max 6), void shield counts." },
      { name: "ship_build.DERIVED", group: "Ship build pipeline", summary: 'After the fold, once per stat line (nominal and current): `set <stat> = \u2026` overwrites the folded value; stat("\u2026") reads it.', use: "House rules on the finished line (armour \u2212 12, shields \xD7 2) gated on ship.house_rules." },
      { name: "ship_build.MODIFIERS", group: "Ship build pipeline", summary: 'Once per modifier source (a rules text on the ship, with the component scope bound to the source): `declare modifier "target" n [core "stat"] [set n] [text "\u2026"]` adds entries to the ship\'s modifier list. shipModifiers() then tallies them and finds the Power adjustments per the system policy (POLICIES.rt1).', use: `"+10 to Ballistic Skill Tests", "the ship suffers \u22122 Power" (Wolf in Sheep's Clothing).` },
      { name: "ship_build.VALIDATE", group: "Ship build pipeline", summary: 'The checks: bound rules once per part carrying their ref (component scope), then unbound rules once for the ship. `declare finding "kind" <message> [value <expr>] [expected <expr>]` reports a problem; the consumer overlays the GM\'s decision.', use: "Lances in the prow on frigates; hull-class eligibility; weapon capacity; a missing essential; two Past Histories." },
      { name: "ship_change.BEFORE", group: "Ship change pipeline", summary: "One change to a ship in play is known and not yet applied. Rules read the `change` scope and may intercept it: `cancel change`, `reduce change by n [min n]`, `set change = n`, `replace change with <effect>`. These verbs are a load-time error anywhere else.", use: "Armour against a kind of loss, immunity to a status." },
      { name: "ship_change.AFTER", group: "Ship change pipeline", summary: "The change is applied. Rules raise further effects (lose, restore, component, set counter, apply_status, roll_on, require_test); crossed_below / crossed_above tell whether this change moved a pool across a value. Besides those effects a ship rule may use emit, declare finding, suppress and (at BEFORE) the intercepts; any other verb is a load-time error here and at upkeep.ROUND_START, and an `unsupported_action` finding where a character's rules run too (the other upkeep checkpoints, table rows, on_pass / on_fail lists).", use: "A Hull Integrity loss that also costs crew; a status gained when Morale falls to 70." },
      { name: "power.EFFECT", group: "Power pipeline", summary: "The power resolves: success/DoS, opposed_won/opposed_dos for opposed powers, effective_psy_rating final. `set rider_dice += \u2026` rolls d10s of direct damage afterwards.", use: "Force weapon rider (+1d10 Energy per DoS on an opposed win, p.145)." }
    ],
    // Read-only variables usable in `when` predicates and action expressions.
    // DERIVED from vocabulary.mjs (Stage 2 — single source): the unscoped facts
    // plus legacy scoped aliases. Each entry lists the scopes it is available in.
    facts: FACT_DOCS,
    // Scoped-only bases (no unscoped form): reach them via <scope>.<name>.
    scopes: {
      names: SCOPE_NAMES,
      summary: 'A fact/function may be read through a scope path \u2014 target.tb, weapon.pen, opposing_weapon.has_quality("Force"). The unscoped name is the attacker scope. Legacy prefixed names (target_sb, opposing_has_quality, \u2026) remain as aliases. For a ship in play, `change` is the change in hand, `source` is the other ship (every ship.* fact, e.g. source.faction) and `relation` is where that ship lies.',
      scopedOnly: [...SCOPED_ONLY_DOCS, ...SCOPED_ONLY_FUNCTION_DOCS]
    },
    // DERIVED from vocabulary.mjs (Stage 2 — single source), incl. legacy aliases.
    functions: FUNCTION_DOCS,
    // Registered mutation targets (Stage 3): `set <slot> (=|+=) <expr>` and
    // `flag <name>` — the primitives every set-verb/flag-verb is sugar for.
    // DERIVED from vocabulary.mjs.
    slots: SLOT_DOCS,
    flags: FLAG_DOCS,
    actions: [
      { syntax: "set <slot> (= | +=) <expr>", at: "per slot", summary: "THE generic mutation (Stage 3): write a registered slot \u2014 see the slots table. The specific set-verbs below (set pen, add_die, reduce_unnatural_toughness, \u2026) are sugar for this." },
      { syntax: "flag <name>", at: "per flag", summary: "THE generic boolean state (Stage 3): raise a registered flag \u2014 see the flags table. prevent_parry/cannot_parry/detonate/fail/keep_highest are sugar for this." },
      { syntax: "declare test|status|table_roll|armour_damage|damage|event \u2026", at: "ON_HIT, POST_ROLL, upkeep.*, \u2026", summary: 'THE generic declaration namespace (Stage 3): alternative surface syntax for require_test / apply_status / roll_on / corrode / emit \u2014 plus `declare damage <expr> [, "reason"]` (Phase 4): direct damage against the actor, used by upkeep ticks (On Fire\'s 1d10/round). `declare damage` is for a character: a ship loses integrity.' },
      { syntax: "require_test \u2026 => damage <expr>", at: "ON_HIT, upkeep.*", summary: "On-fail damage follow-up (Phase 4): the expression (e.g. 1d10) rolls ONLY when the test fails \u2014 Toxified's end-of-turn Toughness test." },
      { syntax: 'require_test "Char" <expr> "text" avoids_hit', at: "ON_HIT", summary: "INVERTED stakes (Phase 5): a PASSED test negates the hit entirely (wounds voided) \u2014 Spray's Challenging (+0) Agility test." },
      { syntax: "require_test \u2026 [=> \u2026] on_pass <action>; <action> \u2026", at: "ON_HIT, upkeep.*", summary: "What a PASSED test does. It comes last, and its list runs to the end of the clause. The declared test carries the list as `onPass` for the caller to run: a ship in play runs it, the attack flows and the upkeep tick do not. `modify` and `note` are refused in it." },
      { syntax: "declare smoke <radius> [duration <expr>]", at: "ON_HIT, ON_MISS", summary: "A smokescreen at the impact/scatter point (Smoke (X), p.149): radius in metres, duration in rounds (1d10+10). On a miss it lands at the scatter point without damage unless the weapon also detonates (Blast)." },
      { syntax: "declare scatter_hit <distance-expr>", at: "ON_HIT", summary: "This HIT scatters (Indirect (X), p.147): the engine rolls the Scatter Diagram direction and attaches {direction, distance} to the hit (distance clamped at 0, e.g. 1d10 \u2212 bs_bonus)." },
      { syntax: 'declare builtin "<record id>" [count <expr>] [at "prow,port,\u2026"] [power <expr>] [space <expr>] [locked] [name "\u2026"] [text "\u2026"]', at: "ship_build.HULL", summary: "A component the hull comes with (its Space already in the hull's; power: per item). Matched on the record id, never the name. Brings an automatic check (kind built_in): that many working, in the slots named (at most 8)." },
      { syntax: 'declare counts_as "<hull class>" [for "<component type>"] [text "\u2026"]', at: "ship_build.HULL", summary: 'The ship may use components of another hull class (all parts, or one type: Outfitted for War, "cruiser" for "Void Shields"). Read by class_granted() in the hull-class checks.' },
      { syntax: 'modify <target> [+|-]<expr | dice> [for crew | role("id") | squadrons | allies(n) | enemies(n) | ships[(n)] | other_ships[(n)]] [per degree] [min <expr>] [arc "prow"] [group "\u2026"] [label "\u2026"] [text "\u2026"]', at: "ship_build.MODIFIERS", summary: 'A TYPED entry of the ship\'s modifier list. The target says what kind of number changes, with names from fixed lists and registers: stat("armour"), test("Skill"[, "Specialisation"]), action("ship action id"), attack("bs|damage|range|hits|crit|strength"[, "weapon type"]), achievement("objective"), loss("morale|population|integrity"[, "cause"]), table("id"), and incoming(<target>) for the same number on tests made against this ship. A wrong name is a compile error. In a branch that only modifies, the play conditions in `when` \u2014 aboard, in("circumstance"), toggle("id"), undamaged("bridge"), status("Name"), below("morale", 70), counter("name") >= 2 (any comparison with a plain number), arc("prow|port|starboard|aft") and within(5) (void units to the other ship) \u2014 are not tested while the ship is built: they are stored on the entry (typed.when) and tested when a roll is made (evalCondition / selectModifiers in lib/ship-build.mjs), which lists an entry apart as undecided when the state does not hold the answer; build-time facts joined with `and` still gate the branch. A die (1d5) is carried, never rolled. A stat() entry with no condition and no receiver counts in the tally like `declare modifier \u2026 core`. The entry also carries the older display fields (group, core, gate, toggle, receivers, against, action).' },
      { syntax: 'keyword "Name" [(p [= default], \u2026)] [for hull | component | ship] { [meta {\u2026}] <statements> [on <checkpoint> [priority n] [when <predicate>] then <actions>] [example \u2026] }', at: "top level", summary: 'ONE definition of a keyword, bound to every part that carries it (meta ref; default "kw:<name-slug>"). It expands to ordinary rules, one per checkpoint: `modify` / `note` -> "<Name> (keyword modifiers)" at ship_build.MODIFIERS; a plain `modify stat("x") \xB1n` or `= n` (no play condition, receiver, arc or die) ALSO -> "<Name> (keyword stats)" at ship_build.COMPONENTS, so one statement feeds the stat line and the list; `builtin | counts_as | component_modifier | action | action_modifier \u2026` (as after `declare`) -> ship_build.HULL; `require <predicate> else "message" [kind "\u2026"] [field <expr>]` -> "<Name> (keyword check)" at ship_build.VALIDATE (a finding when it fails; `finding "kind" <message> \u2026` states a check in full, as after `declare`; slot("prow,dorsal"), hull_at_least("cruiser") and hull_at_most("frigate") check their names at compile time). `when <predicate> then a; b` gates the statements joined by ";". A parameter is a number the carrier supplies (part.params[ref] = [2] or { n: 2 }); a missing value with no default skips the rule and reports a keyword_parameter finding. `on <checkpoint> [priority n] [when <predicate>] then <actions>` is an event rule for a ship in play -> "<Name> (keyword event <n>)" at ship_change.BEFORE | ship_change.AFTER | upkeep.TURN_START | upkeep.TURN_END | upkeep.ROUND_START | upkeep.ROUND_END; it runs once for each working part that carries the keyword (meta { always }: working or not; one meta block at most), `component this` is that part, and a parameter is a value in it (reduce change by n). In the play conditions of a `modify` a parameter cannot stand for the number. `example "label" [(args)] { given category|hull_class|faction|location|craftsmanship|type "\u2026" | variable n | house_rules | in "circumstance" | toggle "id" on|off | part "<record id>" [count n] [at "slot"]   expect stat("x") n | modify <target> n [for \u2026] | finding ["kind"] | no finding | builtin "<record id>" [count n] }` is a test the definition carries: runKeywordExamples(sources) (lib/keyword-examples.mjs) builds a small ship for each and reports. An example may also be played through the ship kernel: `given pool "morale" 75 | status "Crippled" | crew_rating 40, then apply <effect> | tick in the written order, dice "label" n   expect event lose|restore [<pool>] n | pool "morale" 72 | status "Shaken" | no status "Shaken" | fired | not fired` (tick: one round passes; fired: an event rule of this keyword ran). A pool the rules give no maximum starts at 100. It fails when a forced die is left over, when the kernel reports a finding it does not expect, or when an expectation cannot be checked.' },
      { syntax: 'note "<text>" [label "\u2026"] [group "\u2026"]', at: "ship_build.MODIFIERS", summary: "Prose the ship sheet shows and nothing computes (a shown entry with no number)." },
      { syntax: 'register <kind> { "id" [as "Label"] [default on|off] [reset round|never], \u2026 }', at: "top level", summary: 'The names typed modifiers may use. Kinds: skill, ship_action, objective, circumstance, toggle, table, weapon_type, loss_cause, role, counter, status. `reset` belongs to counters: back to 0 each round, or never (the default). Declarations of one kind merge across files (POST /api/ship checks every file against all of them and returns them as `registers`). A counter must be declared to be used; status names are checked once any status is declared, and the name in a typed modifier\'s status("\u2026") condition always.' },
      { syntax: 'declare component_modifier type "<type>" | ref "<record id>" power_generated|power|space|capacity_percent <expr> [text "\u2026"]', at: "ship_build.HULL", summary: "A change to other components' numbers: power_generated (only parts that generate Power), power, space \u2014 counted in shipTotals (component_adjustments) \u2014 or capacity_percent (the consumer's torpedo magazine)." },
      { syntax: 'declare action "<name>" [text "\u2026"]', at: "ship_build.HULL", summary: "A ship action the hull or a component grants (Harvest plasma); listed by the consumer." },
      { syntax: 'declare action_modifier "<action>" <field> <expr> [text "\u2026"]', at: "ship_build.HULL", summary: "A bonus to a ship action's procedure (POLICIES.rt1.ship.actions, POST /api/ship/action): Extended Repairs hull_integrity 2 (Easy to Repair), test n." },
      { syntax: 'declare finding "kind" <message-expr> [value <expr>] [expected <expr>] [field <expr>] [source "citation"]', at: "ship_build.VALIDATE", summary: `Report a check the ship fails (field: what it is about, e.g. the location; source: the rule's citation) (slot, eligibility, capacity, essential_missing, complication_limit, \u2026): the message may join text and facts with +, e.g. ship.hull_record + " has " + capacity_at("prow") + " prow weapon slot(s)".` },
      { syntax: 'declare modifier "target" <expr> [core "stat"] [set <expr>] [text "sentence"] [group "\u2026"] [arc "prow|port|starboard|aft"] [min <expr>] [action "\u2026"] [gate "circumstance"] [toggle "label"] [trigger "\u2026"] [receivers "\u2026"] [range <expr>] [duration <expr>] [component "type"] [against] [shown]', at: "ship_build.MODIFIERS", summary: `An entry of the ship's modifier list: what it modifies, by how much, the ship stat it counts toward (core), a value it provides (set), and the sentence it comes from. Consecutive entries with one sentence form one line. The other clauses (GM 2026-12-21) say where and when it applies and travel on the entry: group (the modifier group: Ship stats, Crew tests, Morale damage, \u2026), arc (an arc-only stat: totals as armour_prow \u2026), min (its own minimum, e.g. Morale damage "to a minimum of 1"), action (a Voidship Extended Action, Manoeuvre or Ramming/Boarding action), gate (a circumstance that must hold where it is applied, e.g. "Aboard"), toggle (offered as an opt-in toggle; GM can override), trigger (the programmatic condition that exposes the toggle, e.g. "Crippled"), receivers / range / duration (an aura on others), component (a component type it modifies), against (applies to tests made against this ship), shown (shown on the ship sheet, no number). An entry with action, gate, toggle, trigger, receivers, component, against or shown is situational: listed, never added to the stat tally.` },
      { syntax: 'lose <pool> <expr> [cause "\u2026"]', at: "ship_change.AFTER, upkeep.*", summary: 'A ship in play loses points from a pool: integrity, population or morale. `cause` names why ("fire"), for typed modifiers and for change.cause. Like the four effects below it, it raises one record for the ship kernel to apply; the attack, test and power flows do not read it, so lose, restore, component and set counter are a load-time error in their rules. Once the rules hold a `register loss_cause`, `cause` must be one of the names registered.' },
      { syntax: "restore <pool> <expr>", at: "ship_change.AFTER, upkeep.*", summary: "A ship in play regains points in a pool." },
      { syntax: "component <selector> becomes intact|unpowered|damaged|destroyed", at: "ship_change.AFTER, upkeep.*", summary: `Sets a component's state. The selector is chosen (the caller's input), this (the component the rule is bound to), struck (the one that was hit), random ["type"] (rolled over the working ones), named("\u2026") or of_type("\u2026") (the first whose whole name or type matches, case-blind). None matching is a finding and changes nothing.` },
      { syntax: "component <selector> gains|loses on_fire|depressurised|disabled", at: "ship_change.AFTER, upkeep.*", summary: `Raises or lowers a component's flag, with the same selectors. A rule tells the two apart by change.gained; change.to is the name of the flag gained, and "" when one is lost.` },
      { syntax: 'set counter "name" (= | +=) <expr>', at: "ship_change.AFTER, upkeep.*", summary: 'Sets or adds to one of the ship\'s counters, declared with `register counter`; counter("name") reads it. A ship_change rule tells counters apart by change.kind == "counter" and change.to == "name".' },
      { syntax: "cancel change", at: "ship_change.BEFORE", summary: "The change in hand does not happen." },
      { syntax: "reduce change by <expr> [min <expr>]", at: "ship_change.BEFORE", summary: "Lowers the change in hand; `min` is the least that remains after this reduction. In one `then` list it acts after any `set change`, whatever the written order." },
      { syntax: "set change = <expr>", at: "ship_change.BEFORE", summary: "Gives the change in hand this amount. In one `then` list it acts before every `reduce change`, whatever the written order." },
      { syntax: "replace change with <effect>", at: "ship_change.BEFORE", summary: "Another effect happens instead: lose, restore, component, set counter, apply_status, clear_status, roll_on or require_test." },
      { syntax: 'add modifier "key" = <expr>', at: "MODIFIERS, DAMAGE_MODS", summary: "Add a named modifier (to-hit or damage) with the given value." },
      { syntax: 'set modifier "key" = <expr>', at: "MODIFIERS, DAMAGE_MODS", summary: "Set/overwrite a named modifier's value." },
      { syntax: 'cancel modifier "key"', at: "MODIFIERS, DAMAGE_MODS", summary: "Remove a named modifier entirely." },
      { syntax: "multiply_hits <expr>", at: "HIT_COUNT_MULT", summary: "Multiply the number of extra hits by N." },
      { syntax: "set pen += <expr>  /  set pen = <expr>", at: "PENETRATION", summary: `Increase (or set) the hit's armour penetration. "+= pen" doubles it.` },
      { syntax: "set rf_threshold = <expr>", at: "DIE_ADJUST", summary: "Set the natural die value that triggers Righteous Fury (default 10; e.g. Vengeful lowers it)." },
      { syntax: "set jam_threshold = <expr>", at: "POST_ROLL", summary: "Set the ranged jam threshold (jams on roll > threshold; default 96). Reliable/Unreliable & craftsmanship use this." },
      { syntax: "set damage_type = <expr>", at: "DAMAGE_POOL, DIE_ADJUST", summary: `Override this hit's damage type (e.g. Sanctified \u2192 "Holy", Force \u2192 "Energy"); surfaced on the damage result. Set it before damage is rolled.` },
      { syntax: "set scatter = <expr>  /  set scatter += <expr>", at: "ON_MISS", summary: "Set the base scatter distance (activates scatter) / add a DSL-alterable distance modifier. Final distance = max(0, base + modifiers); the engine rolls the 1d10 direction." },
      { syntax: "floor_die <expr>", at: "DIE_ADJUST", summary: "Raise any damage die below N up to N (Proven)." },
      { syntax: "cap_die <expr>", at: "DIE_ADJUST", summary: "Cap any damage die above N at N (Primitive)." },
      { syntax: 'emit "name", "text"', at: "POST_ROLL", summary: "Attach a named narrative effect (with optional description) to the result." },
      { syntax: 'suppress "Rule Name"', at: "any", summary: "Skip another rule by name for the rest of this checkpoint run (must run at lower priority than the target). E.g. Overheats suppresses the baseline Jam mechanic." },
      { syntax: 'require_test "Characteristic" <expr> "on-fail" [=> roll_on "Table" | => apply_status "Cond" [value/duration/location <expr>]]', at: "ON_HIT", summary: 'Declare a test the target must pass (modifier = expr) or suffer the on-fail consequence. Auto-rolled when enabled. The optional => follow-up on a FAILED test rolls a roll_table (Hallucinogenic) or applies a Condition with optional structured vars (Flame \u2192 On Fire duration "until extinguished").' },
      { syntax: 'roll_on "Table Name" [+ <expr>] [area <expr>] [row "Outcome text"]', at: "ON_HIT, ON_MISS", summary: 'Roll on a roll_table (defined with the roll_table block); the engine rolls its die (+ optional modifier), records the matching row, and applies any statuses it carries. Optional `area` surfaces a radius with the result (Haywire field area). Optional `row` names the outcome by its text (case-insensitive) instead of rolling; an unknown row is an error. A table row may also carry effects \u2014 5: "Sparks" then emit "Sparks" \u2014 returned with the result as `actions`; the attack, parry and power flows do not run them. Used by Haywire and by Blast (Scatter Diagram).' },
      { syntax: 'apply_status "name" [value <expr>] [duration <expr>] [location <expr>] [, "reason"]', at: "ON_HIT", summary: 'Apply a Condition to the target (e.g. Prone, Crippled) with optional structured variables \u2014 severity value (e.g. Crippling(X) \u2192 value X), duration in rounds, and hit location \u2014 plus an optional reason shown in the report. On a ship in play a duration in words ("until extinguished") never counts down: the status stays until clear_status.' },
      { syntax: 'clear_status "name"', at: "upkeep.*", summary: 'The actor loses the named Condition. The match is on the whole name, ignoring case, spaces, "-" and "_"; the tick reports a `cleared` event when there was one to remove.' },
      { syntax: "corrode <expr>", at: "ON_HIT", summary: "Corrosive: reduce the struck location's Armour Points by <expr> (cumulative across hits); any overflow beyond current AP \u2014 or all of it if unarmoured \u2014 is dealt to the target as wounds, ignoring Toughness." },
      { syntax: 'bump_quality "Name" by <expr>', at: "DAMAGE_POOL, PENETRATION", summary: "Increase an existing weapon quality's rating in place, e.g. Maximal raising Blast (3) \u2192 Blast (5). No-op if the weapon lacks the quality." },
      { syntax: 'add_quality "Name"', at: "any", summary: 'Grant the weapon a quality this shot (e.g. Maximal granting Recharge), so has_quality("Name") becomes true for later checkpoints. No-op if already present.' }
    ],
    expressions: [
      "Numbers: 10, 0, etc. Negatives via unary minus: -20.",
      "Dice literals: 1d10, 2d6 \u2014 rolled when the action runs, using the engine RNG.",
      "Percentage chance: chance(25) rolls a d100 and is true on 25 or less, e.g. when chance(25) then \u2026.",
      "Arithmetic: + - * / with parentheses, e.g. (sb * 2) + 1.",
      'Facts and functions may appear in expressions, e.g. quality_level("Proven", 2).',
      "Strings use double or single quotes; booleans are true / false."
    ],
    operators: {
      logical: ["and", "or", "not"],
      comparison: ["==", "!=", ">", "<", ">=", "<="],
      arithmetic: ["+", "-", "*", "/"],
      grouping: ["( )"]
    }
  };
  var DOCUMENTED_CHECKPOINTS = DSL_DOCS.checkpoints.map((c) => c.name);
  var DOCUMENTED_FACTS = DSL_DOCS.facts.map((f) => f.name);
  var DOCUMENTED_FUNCTIONS = DSL_DOCS.functions.map((f) => f.signature.split("(")[0]);

  // api/lib/encounter.mjs
  var ENCOUNTER_SCHEMA_VERSION = 1;
  function emptyEncounter() {
    return { schemaVersion: ENCOUNTER_SCHEMA_VERSION, kind: "dh2.encounter", round: 1, actors: {} };
  }
  function encounterActor(encounter, key, name = key) {
    if (!encounter.actors) encounter.actors = {};
    if (!encounter.actors[key]) {
      encounter.actors[key] = {
        name,
        stats: { characteristics: {}, unnatural: {}, talents: [], traits: [] },
        conditions: [],
        armourDamage: {},
        cooldowns: {},
        wounds: { taken: 0 }
      };
    }
    return encounter.actors[key];
  }
  var clone = (x) => JSON.parse(JSON.stringify(x));
  var PHASE_TO_CHECKPOINT = {
    TURN_START: CHECKPOINTS.UPKEEP_TURN_START,
    TURN_END: CHECKPOINTS.UPKEEP_TURN_END,
    ROUND_END: CHECKPOINTS.UPKEEP_ROUND_END
  };
  function tickEncounter(encounter, phase, registry = defaultRegistry, rng = Math.random, actorKey = null) {
    const checkpoint = PHASE_TO_CHECKPOINT[phase];
    if (!checkpoint) throw new Error(`Unknown upkeep phase '${phase}' (TURN_START | TURN_END | ROUND_END)`);
    const out = clone(encounter);
    if (!out.actors) out.actors = {};
    const events = [];
    const keys = actorKey ? [actorKey] : Object.keys(out.actors);
    for (const key of keys) {
      const actor = out.actors[key];
      if (!actor) continue;
      const ctx = new RollContext({
        action: "Upkeep",
        isMelee: false,
        rangeBand: "",
        aimValue: 0,
        rng,
        qualities: [],
        craftsmanship: "Common",
        talents: actor.stats?.talents ?? [],
        traits: actor.stats?.traits ?? [],
        statuses: actor.conditions,
        circumstances: [],
        combat: { dualWielding: false, firingOffhand: false, firingBoth: false },
        modifiers: {},
        effects: [],
        targetEffects: { tests: [], statuses: [], armour: [], cleared: [] },
        declaredDamage: []
      });
      runCheckpoint(registry, checkpoint, ctx);
      for (const d2 of ctx.declaredDamage ?? []) {
        actor.wounds.taken += d2.amount;
        events.push({ actor: key, type: "damage", source: d2.source, amount: d2.amount, reason: d2.reason });
      }
      for (const { status } of ctx.targetEffects.cleared) {
        const kept = actor.conditions.filter((c) => normName(nameOf(c)) !== normName(status));
        if (kept.length === actor.conditions.length) continue;
        actor.conditions = kept;
        events.push({ actor: key, type: "cleared", source: status });
      }
      for (const t of ctx.targetEffects.tests) {
        const charKey = t.characteristic?.toLowerCase().startsWith("t") ? "t" : t.characteristic?.toLowerCase().startsWith("a") ? "ag" : t.characteristic?.toLowerCase().startsWith("w") ? "wp" : null;
        const target = charKey != null ? actor.stats.characteristics?.[charKey] ?? 0 : 0;
        const unnatural = charKey != null ? actor.stats.unnatural?.[charKey] ?? 0 : 0;
        const tt = rollTest({ target, modifiers: { test: t.modifier }, label: `${t.characteristic} test (upkeep)`, unnatural, system: encounter.system ?? "dh2" }, rng);
        const ev = { actor: key, type: "test", source: t.source, characteristic: t.characteristic, roll: tt.roll, threshold: tt.modifiedTarget, success: tt.success, dos: tt.dos, dof: tt.dof };
        if (!tt.success) {
          ev.outcome = t.onFail;
          if (typeof t.onFailDamage === "function") {
            ev.damage = t.onFailDamage();
            actor.wounds.taken += ev.damage;
          }
          if (t.onFailApply) {
            actor.conditions.push({ name: t.onFailApply.name, severity: t.onFailApply.value ?? null, duration: t.onFailApply.duration ?? null, location: t.onFailApply.location ?? null });
            ev.applied = t.onFailApply.name;
          }
        }
        events.push(ev);
      }
      for (const e of ctx.effects ?? []) events.push({ actor: key, type: "note", source: e.name, reason: e.effect });
      if (phase === "TURN_END" && actor.cooldowns?.recharge) {
        actor.cooldowns.recharge = false;
        events.push({ actor: key, type: "cooldown", source: "Recharge", reason: "weapon recharged \u2014 may fire again" });
      }
      if (phase === "ROUND_END") {
        const kept = [];
        for (const c of actor.conditions) {
          let keep = true;
          if (typeof c.duration === "number") {
            c.duration -= 1;
            if (c.duration <= 0) {
              keep = false;
              events.push({ actor: key, type: "expired", source: c.name, reason: "duration elapsed" });
            }
          }
          if (keep && typeof c.decay === "number" && typeof c.severity === "number") {
            c.severity -= c.decay;
            if (c.severity <= 0) {
              keep = false;
              events.push({ actor: key, type: "expired", source: c.name, reason: "decayed to nothing" });
            } else {
              events.push({ actor: key, type: "decay", source: c.name, reason: `severity \u2192 ${c.severity}` });
            }
          }
          if (keep) kept.push(c);
        }
        actor.conditions = kept;
      }
    }
    if (phase === "ROUND_END" && !actorKey) out.round += 1;
    return { encounter: out, events };
  }
  function mergeActorState(combatant, encounter, key) {
    const actor = encounter?.actors?.[key];
    if (!actor) return combatant;
    const merged = { ...combatant };
    const have = new Set((merged.conditions ?? []).map((c) => typeof c === "object" ? c.name : c));
    merged.conditions = [...merged.conditions ?? [], ...actor.conditions.filter((c) => !have.has(c.name))];
    return merged;
  }
  function harvestEngagement(encounter, attackerKey, defenderKey, result, { attackerName, defenderName } = {}) {
    const out = clone(encounter ?? emptyEncounter());
    const atk = encounterActor(out, attackerKey, attackerName ?? attackerKey);
    const def = encounterActor(out, defenderKey, defenderName ?? defenderKey);
    if ((result.attack?.effects ?? []).some((e) => e.name === "Recharge")) {
      atk.cooldowns.recharge = true;
    }
    for (const hit of result.attack?.hits ?? []) {
      if (hit.evaded || hit.fieldAbsorbed) continue;
      for (const ar of hit.targetEffects?.armour ?? []) {
        const loc = hit.location ?? "Body";
        def.armourDamage[loc] = (def.armourDamage[loc] ?? 0) + (ar.amount ?? 0);
      }
      for (const st of hit.targetEffects?.statuses ?? []) {
        def.conditions.push({ name: st.status, severity: st.value ?? null, duration: st.duration ?? null, location: st.location ?? null });
      }
      def.wounds.taken += (hit.soak?.woundsInflicted ?? 0) + (hit.corrosiveWounds ?? 0);
    }
    return out;
  }

  // api/lib/kernel.mjs
  var MAX_CHAIN_DEPTH = 8;
  var MAX_RUN_EVENTS = 200;
  var MAX_TICK_EVENTS = 5e3;
  var MAX_RUN_WORK = 1e6;
  var newWork = (max = MAX_RUN_WORK) => ({ n: 0, max });
  function createRun({
    encounter,
    rules,
    rng = Math.random,
    system = "dh2",
    inputs = {},
    relation = null,
    maxEvents = Infinity,
    work = newWork()
  }) {
    return {
      maxEvents,
      work,
      stopped: false,
      encounter: structuredClone(encounter),
      events: [],
      log: [],
      findings: [],
      undecided: [],
      rng,
      system,
      rules,
      inputs,
      relation,
      budget: { from: 0, where: {} },
      chainsStopped: /* @__PURE__ */ new Set()
    };
  }
  function workSpent(run) {
    if (run.work.n < run.work.max) return false;
    if (!run.stopped) run.findings.push({ kind: "work_limit", limit: run.work.max, ...run.budget.where });
    run.stopped = true;
    return true;
  }
  function spend(run, units = 1) {
    run.work.n += units;
    return !workSpent(run);
  }
  function report(run, finding) {
    run.findings.push(finding);
    spend(run);
  }
  function startBudget(run, where = {}) {
    run.budget = { from: run.events.length, where };
  }
  function runSpent(run) {
    if (run.stopped || workSpent(run)) return true;
    if (run.events.length < run.maxEvents) return false;
    run.stopped = true;
    report(run, { kind: "event_limit", limit: run.maxEvents, scope: "tick", ...run.budget.where });
    return true;
  }
  function budgetSpent(run) {
    if (runSpent(run)) return true;
    if (run.events.length - run.budget.from < MAX_RUN_EVENTS) return false;
    if (!run.budget.told) report(run, { kind: "event_limit", limit: MAX_RUN_EVENTS, ...run.budget.where });
    run.budget.told = true;
    return true;
  }
  var isAmount = (n) => Number.isFinite(n) && n >= 0;
  var isOpenEnded = (duration) => typeof duration === "string" && duration.trim() !== "" && Number.isNaN(Number(duration));
  var own = (table, key) => table && Object.hasOwn(table, key) ? table[key] : void 0;
  function depthUnder(run, parent) {
    let depth = 0;
    for (let id = parent; id !== null; id = run.events[id.slice(1) - 1]?.parent ?? null) depth += 1;
    return depth;
  }
  function shipNow(actor) {
    const { build } = actor;
    if (!build) return null;
    const broken = (build.parts ?? []).filter((p) => ["damaged", "destroyed"].includes(partState(p)));
    const damaged = [...build.damaged ?? [], ...broken.flatMap((p) => [p.type ?? p.role, p.name])];
    return {
      ...build,
      toggles: { ...build.toggles, ...actor.toggles },
      conditions: [...build.conditions ?? [], ...(actor.statuses ?? []).map((s) => s.name)],
      statuses: actor.statuses ?? [],
      damaged: [...new Set(damaged.filter(Boolean).map((x) => String(x).trim().toLowerCase()))]
    };
  }
  var circumstancesNow = (encounter, { build }) => [.../* @__PURE__ */ new Set([...encounter.environment?.circumstances ?? [], ...build?.circumstances ?? build?.situations ?? []])];
  function relationNow(encounter, actorKey, otherKey, over) {
    const declared = own(encounter.relations, `${actorKey}>${otherKey}`);
    return declared || over ? { ...declared, ...over } : null;
  }
  function playState(encounter, actorKey, otherKey = null, over = null) {
    const actor = encounter.actors[actorKey];
    const relation = relationNow(encounter, actorKey, otherKey, over);
    const ship = shipNow(actor);
    const gained = actor.statuses ?? [];
    const known = new Set(gained.map((s) => normName(s.name)));
    const listed = shipConditions(ship).filter((name) => !known.has(normName(name))).map((name) => ({ name }));
    return {
      aboard: true,
      circumstances: circumstancesNow(encounter, actor),
      toggles: ship?.toggles ?? actor.toggles ?? {},
      ...ship ? { damaged: ship.damaged } : {},
      distance: relation?.range ?? null,
      arc: relation?.arc ?? null,
      statuses: [...gained, ...listed],
      pools: actor.pools,
      counters: actor.counters
    };
  }
  function rolledModifier(entry, name, rng) {
    const dice = entry.typed.dice;
    if (!dice) return entry;
    let sum = 0;
    for (let i = 0; i < Math.min(dice.count, MAX_DICE); i++) sum += d(dice.sides, rng, `modifier:${name}`);
    return { ...entry, delta: (dice.negative ? -sum : sum) + dice.bonus };
  }
  var effectName = (e) => e.name ?? e.pool ?? e.table ?? e.characteristic ?? e.selector?.name ?? e.selector?.type ?? e.selector?.by ?? null;
  function chainStopped(run, actorKey, effect, chain) {
    const finding = { kind: "chain_stopped", chain: [...chain], actor: actorKey, effect: effect.kind, name: effectName(effect) };
    const key = JSON.stringify(finding);
    if (run.chainsStopped.has(key)) return;
    run.chainsStopped.add(key);
    report(run, finding);
  }
  function typedModifiers(run, actorKey, query, source) {
    const modifiers = run.rules.modifiersFor(actorKey, run.encounter);
    spend(run, modifiers.reduce((sum, m) => sum + (m.parsed?.length ?? 1), 0));
    const { entries, min, undecided } = selectModifiers(modifiers, query, playState(run.encounter, actorKey, source, run.relation));
    run.undecided.push(...undecided);
    return { entries: entries.map((e) => rolledModifier(e, query.name, run.rng)), min, undecided };
  }
  var sumOf = (entries) => entries.reduce((sum, e) => sum + (Number(e.delta) || 0), 0);
  function intercept(change, standing) {
    if (change.set !== void 0) change.amount = change.set;
    for (const { by, min } of change.reductions ?? []) {
      change.amount = Math.max(change.amount - Math.max(0, by), Math.min(change.amount, Math.max(min ?? 0, standing)));
    }
    delete change.set;
    delete change.reductions;
  }
  function kernelContext(run, actorKey, { source, change = null, part = null, args = null }) {
    const actor = run.encounter.actors[actorKey];
    const sourceActor = own(run.encounter.actors, source);
    const inPlay = (a) => a?.build ? { ...shipNow(a), circumstances: circumstancesNow(run.encounter, a) } : null;
    return new RollContext({
      kernel: true,
      actorKey,
      raised: [],
      effects: [],
      findings: run.findings,
      log: run.log,
      rng: run.rng,
      system: run.system,
      actor,
      statuses: actor.statuses,
      circumstances: circumstancesNow(run.encounter, actor),
      change,
      part,
      params: args,
      ship: inPlay(actor),
      sourceShip: inPlay(sourceActor),
      // the `ship` and `source` scopes
      relation: relationNow(run.encounter, actorKey, source, run.relation)
    });
  }
  function runRules(run, checkpoint, actorKey, event, change, { source, chain, replaced, indirect, afterEach = () => {
  } }) {
    const fired = [], raised = [], ran = [];
    let replacedBy = {};
    const ctx = kernelContext(run, actorKey, { source, change });
    const couldFire = (eff) => !eff.when || [0, 1 - Number.EPSILON].some((face) => eff.when({ ...ctx, rng: () => face }));
    const reaching = run.rules.bound(actorKey, run.encounter, checkpoint, run.work);
    const effects = Array.isArray(reaching) ? reaching.filter((e) => e.checkpoint === checkpoint).sort((a, b) => a.priority - b.priority || (a._seq ?? 0) - (b._seq ?? 0)) : reaching;
    const guard = (eff) => ({
      id: eff.id,
      name: eff.name,
      source: eff.source,
      when: () => {
        ctx.part = eff.part ?? null;
        ctx.params = eff.args ?? null;
        if (change?.cancelled || change?.replacement) return false;
        const id = eff.qualifiedId;
        if (!chain.includes(id)) return !eff.when || eff.when(ctx);
        if ((indirect || id !== chain.at(-1)) && !replaced.includes(id) && couldFire(eff)) chainStopped(run, actorKey, event, [...chain, id]);
        return false;
      },
      apply: () => {
        const found = run.findings.length, told = ctx.effects.length;
        eff.apply(ctx);
        spend(run, 1 + run.findings.length - found + ctx.effects.length - told + ctx.raised.length);
        ran.push(eff.qualifiedId);
        if (!fired.includes(eff.qualifiedId)) fired.push(eff.qualifiedId);
        const from = { part: eff.part?.uid ?? null, args: eff.args ?? null };
        for (const record of ctx.raised.splice(0)) raised.push({ record, by: eff.qualifiedId, ...from });
        if (change?.replacement) replacedBy = from;
        afterEach(change);
      }
    });
    function* guarded() {
      for (const eff of effects) {
        if (!spend(run)) return;
        yield guard(eff);
      }
      workSpent(run);
    }
    const logged = run.log.length;
    runCheckpoint({ at: guarded }, checkpoint, ctx);
    run.log.slice(logged).forEach((entry, i) => {
      entry.actor = actorKey;
      entry.rule = ran[i];
    });
    for (const e of ctx.effects) run.log.push({ checkpoint, actor: actorKey, report: e.name, text: e.effect });
    return { fired, raised, replacedBy };
  }
  function runUpkeep(run, checkpoint, actorKey, { source = null } = {}) {
    startBudget(run, { actor: actorKey, checkpoint });
    const { raised } = runRules(run, checkpoint, actorKey, null, null, { source, chain: [], replaced: [], indirect: false });
    for (const { record, by, ...from } of raised) applyEffect(run, actorKey, record, { source, chain: [by], ...from });
  }
  function applyStatement(run, actorKey, action, label, { source = null } = {}) {
    const ctx = kernelContext(run, actorKey, { source });
    applyAction(action, ctx, { ruleName: label });
    for (const record of ctx.raised) applyEffect(run, actorKey, record, { source });
  }
  function recordEvent(run, actorKey, kind, fields, { source, parent }) {
    const event = { id: `e${run.events.length + 1}`, actor: actorKey, kind, ...fields, source, parent, cancelled: false, rules: [] };
    run.events.push(event);
    return event;
  }
  function resolveChange(run, actorKey, event, change, { apply, afterEach }, { source, chain, replaced, indirect }) {
    const met = runRules(run, CHECKPOINTS.SHIP_CHANGE_BEFORE, actorKey, event, change, { source, chain, replaced, indirect, afterEach });
    event.rules = met.fired;
    let raised = met.raised.map((r) => ({ ...r, change }));
    event.cancelled = !!(change.cancelled || change.replacement);
    if (workSpent(run)) event.stopped = true;
    if (change.replacement) {
      const replacement = applyEffect(run, actorKey, change.replacement, {
        source,
        parent: event.id,
        chain: [...chain, ...met.fired],
        replaced: [...replaced, ...met.fired],
        ...met.replacedBy,
        change
      });
      if (replacement) event.replacedBy = replacement.id;
    }
    const applied = event.cancelled || event.stopped ? null : apply(change);
    if (applied) {
      const then = runRules(run, CHECKPOINTS.SHIP_CHANGE_AFTER, actorKey, event, applied, { source, chain, replaced, indirect });
      event.rules = [...event.rules, ...then.fired];
      raised = [...raised, ...then.raised.map((r) => ({ ...r, change: applied }))];
    }
    for (const { record, by, ...from } of raised) applyEffect(run, actorKey, record, { source, parent: event.id, chain: [...chain, by], replaced, ...from });
    return event;
  }
  function changePool(run, actorKey, effect, opts) {
    const actor = run.encounter.actors[actorKey];
    const pool = own(actor.pools, effect.pool);
    if (typeof pool?.cur !== "number") {
      report(run, { kind: "no_pool", actor: actorKey, pool: effect.pool });
      return null;
    }
    const losing = effect.kind === "lose";
    const event = recordEvent(run, actorKey, effect.kind, {
      pool: effect.pool,
      requested: effect.amount,
      amount: 0,
      before: pool.cur,
      after: pool.cur,
      ...losing ? { cause: effect.cause ?? null } : {}
    }, opts);
    const badAmount = (amount) => {
      report(run, { kind: "bad_amount", actor: actorKey, pool: effect.pool, amount });
      return event;
    };
    if (!isAmount(effect.amount)) return badAmount(effect.amount);
    const change = { kind: effect.kind, pool: effect.pool, amount: effect.amount, cause: effect.cause ?? null };
    let standing = 0;
    if (losing) {
      const { entries, min, undecided } = typedModifiers(run, actorKey, { kind: "loss", name: effect.pool, cause: effect.cause ?? void 0 }, opts.source);
      change.amount = moraleDamage(effect.amount, entries);
      standing = Math.min(effect.amount, min ?? 0);
      if (undecided.length) event.undecided = undecided;
    }
    const apply = () => {
      if (!isAmount(change.amount)) {
        badAmount(change.amount);
        return null;
      }
      const room = losing ? pool.cur : (pool.max ?? Infinity) - pool.cur;
      event.amount = Math.min(change.amount, Math.max(0, room));
      pool.cur += losing ? -event.amount : event.amount;
      event.after = pool.cur;
      return event.amount > 0 ? { kind: effect.kind, pool: effect.pool, amount: event.amount, cause: change.cause, before: event.before, after: event.after } : null;
    };
    return resolveChange(run, actorKey, event, change, { apply, afterEach: (c) => intercept(c, standing) }, opts);
  }
  var STATUS_FIELDS = ["name", "severity", "duration", "location"];
  function changeStatus(run, actorKey, effect, opts) {
    const actor = run.encounter.actors[actorKey];
    const { kind, name } = effect;
    if (typeof name !== "string" || !name.trim()) {
      report(run, { kind: "no_status_name", actor: actorKey, effect: kind });
      return null;
    }
    const gaining = kind === "status";
    const entry = { name, severity: effect.value ?? null, duration: effect.duration ?? null, ...effect.location != null ? { location: effect.location } : {} };
    const isText = { location: (x) => typeof x === "string", duration: isOpenEnded };
    const bad = (field) => !Number.isFinite(entry[field]) && !isText[field]?.(entry[field]);
    for (const field of ["severity", "duration", "location"]) if ((entry[field] ?? null) !== null && bad(field)) {
      report(run, { kind: "bad_amount", actor: actorKey, status: name, field, amount: entry[field] });
      return null;
    }
    const at = actor.statuses.findIndex((s) => normName(s.name) === normName(name));
    const had = at >= 0, old = actor.statuses[at];
    const event = recordEvent(run, actorKey, kind, { ...gaining ? { ...entry, reason: effect.reason ?? null } : { name }, had }, opts);
    const change = { kind, to: name };
    const apply = () => {
      if (!had && gaining) actor.statuses.push(entry);
      else if (had) actor.statuses.splice(at, 1, ...gaining ? [entry] : []);
      const changed = gaining ? !had || STATUS_FIELDS.some((f) => (old[f] ?? null) !== (entry[f] ?? null)) : had;
      if (changed && actor.build) run.rules.derive?.(run, actorKey, event);
      return gaining === had ? null : { ...change };
    };
    return resolveChange(run, actorKey, event, change, { apply }, opts);
  }
  function changeCounter(run, actorKey, effect, opts) {
    const { counters } = run.encounter.actors[actorKey];
    const { name, value } = effect;
    if (!run.rules.registers?.counter?.some((c) => c.id === name)) {
      report(run, { kind: "no_counter", actor: actorKey, counter: name });
      return null;
    }
    if (!Number.isFinite(value)) {
      report(run, { kind: "bad_amount", actor: actorKey, counter: name, amount: value });
      return null;
    }
    const before = own(counters, name) ?? 0;
    const event = recordEvent(run, actorKey, "counter", { name, before, after: before }, opts);
    const change = { kind: "counter", to: name };
    const apply = () => {
      event.after = effect.op === "+=" ? before + value : value;
      counters[name] = event.after;
      return event.after === before ? null : { ...change };
    };
    return resolveChange(run, actorKey, event, change, { apply }, opts);
  }
  var under = (opts, event) => ({ ...opts, parent: event.id, indirect: true, replaced: [] });
  function runActions(run, actorKey, actions, event, opts, label) {
    const part = run.encounter.actors[actorKey].build?.parts?.find((p) => p.uid === opts.part) ?? null;
    for (const action of actions) {
      if (!spend(run)) return;
      const found = run.findings.length;
      const ctx = kernelContext(run, actorKey, { source: opts.source, change: opts.change, part, args: opts.args });
      applyAction(action, ctx, { ruleName: label });
      spend(run, run.findings.length - found + ctx.effects.length);
      for (const e of ctx.effects) run.log.push({ event: event.id, actor: actorKey, report: e.name, text: e.effect });
      for (const record of ctx.raised) applyEffect(run, actorKey, record, under(opts, event));
    }
  }
  function rollOnTable(run, actorKey, effect, opts) {
    const table = run.rules.registry.table(effect.table);
    const row = effect.row ?? null, declared = effect.value ?? 0;
    const refuse = (finding) => {
      report(run, { ...finding, actor: actorKey, table: effect.table });
      return null;
    };
    if (!table) return refuse({ kind: "no_table" });
    if (row !== null && !table.rows.some((r) => r.text.toLowerCase() === String(row).toLowerCase())) return refuse({ kind: "no_row", row });
    if (!Number.isFinite(declared)) return refuse({ kind: "bad_amount", amount: declared });
    const { entries, undecided } = row !== null ? { entries: [], undecided: [] } : typedModifiers(run, actorKey, { kind: "table", name: table.name }, opts.source);
    const modifier = row !== null ? 0 : declared + sumOf(entries);
    const { roll, text, statuses, actions } = resolveTable(table, run.rng, modifier, { row });
    const event = recordEvent(run, actorKey, "table", {
      table: table.name,
      roll,
      modifier,
      text,
      ...effect.area != null ? { area: effect.area } : {},
      ...undecided.length ? { undecided } : {}
    }, opts);
    if (row === null && !table.rows.some((r) => r.text === text)) report(run, { kind: "no_matching_row", actor: actorKey, table: table.name, roll });
    for (const name of statuses) applyEffect(run, actorKey, { kind: "status", name }, under(opts, event));
    runActions(run, actorKey, actions, event, opts, `table:${table.name}`);
    return event;
  }
  function crewRating(run, actorKey, source) {
    const { build } = run.encounter.actors[actorKey];
    const base = build?.crewRating ?? build?.crew_rating ?? null;
    if (!Number.isFinite(base)) return { rating: base, undecided: [] };
    const { entries, undecided } = typedModifiers(run, actorKey, { kind: "stat", name: "crew_rating" }, source);
    return { rating: base + sumOf(entries), undecided };
  }
  function takeTest(run, actorKey, effect, opts) {
    const skill = effect.characteristic, declared = effect.value ?? 0;
    if (!Number.isFinite(declared)) {
      report(run, { kind: "bad_amount", actor: actorKey, skill, amount: declared });
      return null;
    }
    const seat = run.inputs.seatTarget ?? run.encounter.actors[actorKey].seats?.crew?.crew_rating ?? null;
    const rated = seat === null ? crewRating(run, actorKey, opts.source) : null;
    const given = rated ? rated.rating : seat;
    if (given === null) report(run, { kind: "no_test_target", actor: actorKey, skill });
    const target = given ?? 0;
    if (!Number.isFinite(target)) {
      report(run, { kind: "bad_amount", actor: actorKey, skill, field: "target", amount: target });
      return null;
    }
    const [ship, crew] = ["ship", "crew"].map((receiver) => typedModifiers(run, actorKey, { kind: "test", name: skill, receiver }, opts.source));
    const undecided = [...rated?.undecided ?? [], ...ship.undecided, ...crew.undecided];
    const t = rollTest({ target, modifiers: { declared, ship: sumOf(ship.entries), crew: sumOf(crew.entries) }, system: run.system, label: `test:${skill}` }, run.rng);
    const event = recordEvent(run, actorKey, "test", {
      skill,
      roll: t.roll,
      target: t.target,
      modifiers: t.modifiers,
      modifiedTarget: t.modifiedTarget,
      success: t.success,
      dos: t.dos,
      dof: t.dof,
      outcome: t.success ? null : effect.onFail ?? null,
      ...undecided.length ? { undecided } : {}
    }, opts);
    const unsupported = (followUp) => report(run, { kind: "unsupported_follow_up", actor: actorKey, skill, followUp });
    if (effect.avoidsHit) unsupported("avoids_hit");
    if (t.success) runActions(run, actorKey, effect.onPass ?? [], event, opts, `on_pass:${skill}`);
    else {
      if (effect.onFailRollTable) applyEffect(run, actorKey, { kind: "table", table: effect.onFailRollTable }, under(opts, event));
      if (effect.onFailApply) applyEffect(run, actorKey, { kind: "status", ...effect.onFailApply }, under(opts, event));
      if (effect.onFailDamage) unsupported("damage");
    }
    return event;
  }
  var HANDLERS = { lose: changePool, restore: changePool, status: changeStatus, clear_status: changeStatus, counter: changeCounter, table: rollOnTable, test: takeTest };
  function registerEffectKind(kind, handler) {
    HANDLERS[kind] = handler;
  }
  function applyEffect(run, actorKey, effect, { source = null, parent = null, chain = [], replaced = [], part = null, args = null, change = null, indirect = false } = {}) {
    if (!own(run.encounter.actors, actorKey)) throw new Error(`Unknown actor '${actorKey}'`);
    const handler = own(HANDLERS, effect.kind);
    if (!handler) {
      report(run, { kind: "unknown_effect", actor: actorKey, effect: effect.kind });
      return null;
    }
    if (budgetSpent(run)) return null;
    if (depthUnder(run, parent) >= MAX_CHAIN_DEPTH) {
      chainStopped(run, actorKey, effect, chain);
      return null;
    }
    return handler(run, actorKey, effect, { source, parent, chain, replaced, part, args, change, indirect });
  }

  // api/lib/ship-actor.mjs
  var FLAG_FIELDS = { on_fire: "onFire", depressurised: "depressurised", disabled: "disabled" };
  var PART_FIELDS = ["state", ...Object.values(FLAG_FIELDS)];
  var isWorking = (part) => part.working !== false && !partDisabled(part);
  var sameText = (a, b) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();
  function newShipActor(build, rulesEntry, { name, system = "dh2", houseRules, environment, work = null } = {}) {
    const ship = structuredClone(build);
    if (houseRules !== void 0) ship.houseRules = !!houseRules;
    const seen = /* @__PURE__ */ new Set();
    for (const p of ship.parts ?? []) {
      if (!p.uid || seen.has(p.uid)) throw new Error(`Component '${p.name ?? ""}' needs a uid of its own (${p.uid ? `'${p.uid}' is taken` : "it has none"})`);
      seen.add(p.uid);
      if (p.working === false && !partDisabled(p)) p.disabled = true;
    }
    const actor = {
      type: "ship",
      name,
      rules: "standard",
      build: ship,
      derived: null,
      pools: Object.fromEntries(LOSS_POOLS.map((pool) => [pool, { cur: null, max: null }])),
      components: {},
      statuses: [],
      counters: {},
      toggles: {},
      magazine: {},
      squadrons: [],
      seats: {}
    };
    return deriveActor(actor, rulesEntry, system, circumstancesNow({ environment }, actor), work);
  }
  function deriveActor(actor, rulesEntry, system = "dh2", circumstances = null, work = null) {
    for (const part of actor.build.parts ?? []) {
      const entry = own(actor.components, part.uid) ?? {};
      for (const field of PART_FIELDS) if (field in entry) part[field] = entry[field];
      if (partDisabled(part)) part.working = false;
      else if ("state" in entry || "disabled" in entry) part.working = true;
    }
    const built = (ship) => buildShip(rulesEntry.registry, ship, { index: rulesEntry.index, system, work });
    const now = { ...shipNow(actor), ...circumstances ? { circumstances } : {} };
    const { current, modifiers = [], facts, findings } = built(now);
    const { nominal } = built({ ...now, damaged: actor.build.damaged, conditions: actor.build.conditions, statuses: [] });
    const linked = sourceParts(actor.build);
    for (const src of actor.build.modifierSources ?? []) {
      if (!isComponentSource(src) || linked.has(src)) continue;
      const message = `${brief(src.name)}: no component of this ship has that name or uid, so its modifiers always count.`;
      if (!addFinding(findings, work, { kind: "modifier_source_unlinked", message, source: src.name })) break;
    }
    tellMissingSources(findings, work, actor.build, rulesEntry.index);
    if (isSpent(work)) {
      if (!findings.some((f) => f.kind === "work_limit")) findings.push({ kind: "work_limit", limit: work.max });
      actor.derived ?? (actor.derived = { nominal, current, modifiers, facts, findings });
      return actor;
    }
    actor.derived = { nominal, current, modifiers, facts, findings };
    for (const [name, pool] of Object.entries(actor.pools)) {
      if (typeof nominal[name] !== "number") continue;
      pool.max = Math.max(0, Math.min(nominal[name], current[name] ?? nominal[name]));
      pool.cur = Math.min(pool.cur ?? pool.max, pool.max);
    }
    return actor;
  }
  function tellMissingSources(findings, work, build, index) {
    const rules = index?.modifiers.bound ?? /* @__PURE__ */ new Map(), sources = byRef(build.modifierSources ?? []);
    for (const [ref, parts] of byRef(build.parts ?? [])) {
      if (!rules.has(ref) || sources.has(ref)) continue;
      for (const part of parts) {
        const uid = brief(part.uid), of = brief(rules.get(ref)[0].keyword ?? ref);
        const message = `${brief(part.name ?? part.uid)}: the modifiers of ${of} do not count, because no modifier source of this ship carries "${brief(ref)}" (add one to modifierSources, with the uid "${uid}").`;
        if (!addFinding(findings, work, { kind: "modifier_source_missing", ref, part: part.name ?? null, uid: part.uid, message })) return;
      }
    }
  }
  function rederive(run, actorKey, event) {
    const actor = run.encounter.actors[actorKey];
    const before = Object.entries(actor.pools).map(([pool, { cur }]) => [pool, cur]);
    deriveActor(actor, run.rules, run.system, circumstancesNow(run.encounter, actor), run.work);
    for (const [pool, cur] of before) {
      const after = actor.pools[pool].cur;
      if (cur !== null && after !== cur) recordEvent(run, actorKey, "pool_capped", { pool, before: cur, after }, { source: event.source, parent: event.id });
    }
  }
  function actorRules(rulesEntry, encounter) {
    const inPlay = /* @__PURE__ */ new Map();
    for (const checkpoint of Object.values(CHECKPOINTS)) {
      inPlay.set(checkpoint, effectsForPhase(rulesEntry.registry.at(checkpoint), "PLAY", { untagged: true }));
    }
    const carriers = /* @__PURE__ */ new WeakMap();
    const carriersOf = (build) => ({ parts: byRef(build.parts ?? []), sources: byRef(build.modifierSources ?? []), linked: sourceParts(build) });
    return {
      registry: rulesEntry.registry,
      index: rulesEntry.index,
      registers: rulesEntry.registers,
      derive: rederive,
      modifiersFor: (key, now = encounter) => {
        const { build, derived } = now.actors[key];
        const broken = new Set((build.parts ?? []).filter((p) => !isWorking(p)).map((p) => p.uid));
        return derived.modifiers.filter((m) => !m.parsed.some((x) => broken.has(x.uid)));
      },
      *bound(key, now, checkpoint, work = null) {
        const { build } = now.actors[key];
        if (!carriers.has(build)) carriers.set(build, carriersOf(build));
        const { parts, sources, linked } = carriers.get(build);
        const partOf = (s) => linked.get(s) ?? s;
        const working = /* @__PURE__ */ new Map();
        const workingWith = (ref) => working.get(ref) ?? working.set(ref, parts.get(ref).filter(isWorking)).get(ref);
        const workingSource = /* @__PURE__ */ new Map();
        const sourceWith = (ref) => {
          if (!workingSource.has(ref)) workingSource.set(ref, sources.get(ref)?.find((s) => isWorking(partOf(s))));
          return workingSource.get(ref);
        };
        for (const e of inPlay.get(checkpoint) ?? []) {
          if (!e.ref) {
            yield e;
            continue;
          }
          let from;
          if (parts.has(e.ref)) from = (e.always ? parts.get(e.ref) : workingWith(e.ref)).map((part) => [part, part]);
          else {
            const source = e.always ? sources.get(e.ref)?.[0] : sourceWith(e.ref);
            from = source ? [[partOf(source), source]] : [];
          }
          for (const [part, carrier] of from) {
            const args = e.params ? bindParams(e, carrier) : null;
            if (args !== MISSING) {
              yield { ...e, part, args };
              continue;
            }
            if (isSpent(work)) return;
            if (work) work.n += 1;
          }
        }
      }
    };
  }
  function selectPart(run, actor, selector, carrier) {
    const parts = (actor.build?.parts ?? []).filter((p) => !p.isHull);
    const ofType = (p) => sameText(p.type ?? p.role, selector.type);
    switch (selector?.by) {
      case "chosen":
        return parts.find((p) => p.uid === run.inputs.component);
      case "this":
        return parts.find((p) => p.uid === carrier);
      case "named":
        return parts.find((p) => sameText(p.name, selector.name));
      case "of_type":
        return parts.find(ofType);
      case "random": {
        const working = parts.filter((p) => isWorking(p) && (selector.type === void 0 || ofType(p)));
        return working.length ? working[d(working.length, run.rng, "component:random") - 1] : void 0;
      }
      default:
        return void 0;
    }
  }
  function changeComponent(run, actorKey, effect, opts) {
    const actor = run.encounter.actors[actorKey];
    const { selector, state, flag } = effect;
    const field = flag === void 0 ? "state" : own(FLAG_FIELDS, flag);
    if (!field || field === "state" && !COMPONENT_STATES.includes(state)) {
      report(run, { kind: "bad_component_change", actor: actorKey, ...flag === void 0 ? { state } : { flag } });
      return null;
    }
    const part = selectPart(run, actor, selector, opts.part);
    if (!part) {
      report(run, { kind: "no_component", selector });
      return null;
    }
    const from = field === "state" ? partState(part) : !!part[field];
    const to = field === "state" ? state : !!effect.on;
    const event = recordEvent(run, actorKey, "component", { uid: part.uid, name: part.name, ...flag === void 0 ? {} : { flag }, from, to }, opts);
    const change = { kind: "component", ...flag === void 0 ? { to } : { flag, gained: to, to: to ? flag : "" } };
    const apply = () => {
      actor.components[part.uid] = { ...own(actor.components, part.uid), [field]: to };
      rederive(run, actorKey, event);
      return from === to ? null : { ...change };
    };
    return resolveChange(run, actorKey, event, change, { apply }, opts);
  }
  registerEffectKind("component", changeComponent);

  // api/lib/ship-encounter.mjs
  var SHIP_ENCOUNTER_VERSION = 2;
  var BASES = ["campaign", "book"];
  var MAX_SHIPS = 50;
  var MAX_EFFECTS = 200;
  var MAX_PART_REFS = 100;
  var MAX_NAME_LENGTH = 200;
  var isShipEncounter = (encounter) => encounter?.schemaVersion === SHIP_ENCOUNTER_VERSION || encounter?.kind === "encounter";
  var fail = (message) => {
    throw new Error(message);
  };
  var isObject = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
  var isBlank2 = (x) => x === null || x === void 0;
  var show = (x) => JSON.stringify(x) ?? String(x);
  function objectAt(x, what) {
    if (!isObject(x)) fail(`${what} must be an object (received ${show(x)?.slice(0, 80)})`);
    return x;
  }
  function listAt(x, what) {
    if (!Array.isArray(x)) fail(`${what} must be an array (received ${show(x)?.slice(0, 80)})`);
    return x;
  }
  function atMost(n, most, what) {
    if (n > most) fail(`${what} has ${n} entries (at most ${most})`);
  }
  function only(x, fields, what) {
    const extra = Object.keys(objectAt(x, what)).find((k) => !fields.includes(k));
    if (extra !== void 0) fail(`${what} has an unknown field '${extra}' (known: ${fields.join(", ")})`);
    return x;
  }
  function numberAt(x, what, min = -Infinity) {
    if (!Number.isFinite(x) || x < min) fail(`${what} must be a number${min > -Infinity ? `, ${min} or more` : ""} (received ${show(x)})`);
    return x;
  }
  function nameAt(x, what) {
    if (typeof x !== "string" || !x.trim()) fail(`${what} must be a name (received ${show(x)})`);
    return x;
  }
  function oneOf(x, list, what) {
    if (!list.includes(x)) fail(`${what}: unknown value ${show(x)} (one of: ${list.join(", ")})`);
    return x;
  }
  var ASKED_BY = { has_circumstance: "circumstance", toggle: "toggle" };
  function playNames(texts, registers) {
    const names = Object.fromEntries(Object.entries(registers).map(([kind, entries]) => [kind, new Set(entries.map((e) => e.id))]));
    for (const text of texts) {
      const tokens = tokenize(text);
      tokens.forEach((t, i) => {
        if (t.type === "string" && tokens[i - 1]?.value === "(") names[own(ASKED_BY, tokens[i - 2]?.value)]?.add(t.value);
      });
    }
    return names;
  }
  function registeredAt(entry, kind, name, what) {
    nameAt(name, what);
    if (!entry.names[kind] || entry.names[kind].has(name)) return name;
    return fail(`${what}: "${name}" is not a registered ${kind} (known: ${entry.registers[kind].map((e) => e.id).join(", ")})`);
  }
  var MAX_CIRCUMSTANCES = 100;
  function circumstancesOf(given, entry, what) {
    atMost(listAt(given, what).length, MAX_CIRCUMSTANCES, what);
    given.forEach((c, i) => registeredAt(entry, "circumstance", c, `${what}[${i}]`));
    return [...new Set(given)];
  }
  function environmentOf(given, entry) {
    const { circumstances = [] } = only(given ?? {}, ["circumstances"], "environment");
    return { circumstances: circumstancesOf(circumstances, entry, "environment.circumstances") };
  }
  function relationOf(key, given, actors) {
    const pair = key.split(">");
    if (pair.length !== 2 || pair[0] === pair[1]) fail(`relations: '${key}' must name two ships as "a>b"`);
    for (const k of pair) if (!own(actors, k)) fail(`relations['${key}']: unknown actor '${k}' (known: ${Object.keys(actors).join(", ")})`);
    const what = `relations['${key}']`;
    const { range = null, arc = null, facing = null } = only(given, ["range", "arc", "facing"], what);
    if (range !== null) numberAt(range, `${what}.range`, 0);
    for (const [field, side] of [["arc", arc], ["facing", facing]]) if (side !== null) oneOf(side, RELATION_ARCS, `${what}.${field}`);
    return { range, arc, facing };
  }
  function seatOf(seat, holder, entry, what) {
    if (seat !== "crew") registeredAt(entry, "role", seat, what);
    return { crew_rating: numberAt(only(holder, ["crew_rating"], `${what}.${seat}`).crew_rating, `${what}.${seat}.crew_rating`) };
  }
  function toggleOf(id, on, entry, what) {
    registeredAt(entry, "toggle", id, what);
    return typeof on === "boolean" ? on : fail(`${what}.${id} must be true or false (received ${show(on)})`);
  }
  function sourceOf(source, encounter) {
    if (isBlank2(source)) return null;
    if (typeof source !== "string" || !own(encounter.actors, source)) fail(`source: unknown actor ${show(source)} (known: ${Object.keys(encounter.actors).join(", ")})`);
    return source;
  }
  function actorAt(encounter, key) {
    const actor = typeof key === "string" ? own(encounter.actors, key) : void 0;
    return actor ?? fail(`Unknown actor ${show(key)} (known: ${Object.keys(encounter.actors).join(", ")})`);
  }
  function systemOf(system) {
    if (typeof system !== "string" || !Object.hasOwn(POLICIES, system)) fail(`Unknown system ${show(system)} (one of: ${Object.keys(POLICIES).join(", ")})`);
    return system;
  }
  function shipKeyAt(key, what) {
    if (!/^[\w-]+$/.test(key) || key === "__proto__") fail(`${what}: the key '${key}' may hold only letters, digits, '_' and '-'`);
  }
  var NO_UIDS = ["__proto__", "constructor", "prototype"];
  function checkBuild(build, what, entry) {
    for (const field of ["conditions", "damaged"]) if (!isBlank2(build[field])) listAt(build[field], `${what}.${field}`).forEach((x, i) => nameAt(x, `${what}.${field}[${i}]`));
    for (const field of ["circumstances", "situations"]) if (!isBlank2(build[field])) build[field] = circumstancesOf(build[field], entry, `${what}.${field}`);
    for (const field of ["parts", "modifierSources"]) if (build[field] !== void 0) listAt(build[field], `${what}.${field}`).forEach((x, i) => objectAt(x, `${what}.${field}[${i}]`));
    for (const field of ["parts", "modifierSources"]) for (const [i, { refs }] of (build[field] ?? []).entries()) {
      const at = `${what}.${field}[${i}].refs`;
      if (!isBlank2(refs)) atMost(listAt(refs, at).length, MAX_PART_REFS, at);
      if (!isBlank2(refs)) refs.forEach((ref, j) => {
        if (typeof ref !== "string") fail(`${at}[${j}] must be text (received ${show(ref)})`);
      });
    }
    for (const field of ["parts", "modifierSources"]) for (const [i, entryOf] of (build[field] ?? []).entries()) for (const key of ["name", "uid", "location", "ref"]) {
      const text = entryOf[key], at = `${what}.${field}[${i}].${key}`;
      if (key !== "uid") optionalText(text, at);
      if (typeof text === "string" && text.length > MAX_NAME_LENGTH) fail(`${at} has ${text.length} characters (at most ${MAX_NAME_LENGTH})`);
    }
    for (const field of ["parts", "modifierSources"]) for (const [i, { index }] of (build[field] ?? []).entries()) {
      if (!isBlank2(index) && !isPlace(index)) fail(`${what}.${field}[${i}].index must be a whole number, 0 or more (received ${show(index).slice(0, 80)})`);
    }
    (build.parts ?? []).forEach(({ state }, i) => {
      if (!isBlank2(state)) oneOf(typeof state === "string" ? state.toLowerCase() : state, COMPONENT_STATES, `${what}.parts[${i}].state`);
    });
    if (!isBlank2(build.toggles)) objectAt(build.toggles, `${what}.toggles`);
    const rating = build.crewRating ?? build.crew_rating;
    if (!isBlank2(rating)) numberAt(rating, `${what}.crewRating`);
    const taken = /* @__PURE__ */ new Set();
    for (const [i, { uid }] of (build.parts ?? []).entries()) {
      if (isBlank2(uid) || uid === "") continue;
      const at = `${what}.parts[${i}].uid`;
      if (NO_UIDS.includes(nameAt(uid, at))) fail(`${at}: '${uid}' cannot be a uid`);
      if (taken.has(uid)) fail(`${at}: '${uid}' is taken`);
      taken.add(uid);
    }
  }
  var DOCUMENT_FIELDS = ["schemaVersion", "kind", "system", "basis", "round", "dslKey", "environment", "relations", "actors"];
  var SHIP_FIELDS = ["type", "name", "rules", "build", "derived", "pools", "components", "statuses", "counters", "toggles", "magazine", "squadrons", "seats", "generatedUids"];
  var mapped = (map, what, read) => Object.fromEntries(Object.entries(objectAt(map, what)).map(([key, value]) => [key, read(key, value)]));
  function readDocument(encounter, entry) {
    only(encounter, DOCUMENT_FIELDS, "encounter");
    systemOf(encounter.system);
    oneOf(encounter.basis, BASES, "encounter.basis");
    if (!Number.isInteger(encounter.round)) fail(`encounter.round must be a whole number (received ${show(encounter.round)})`);
    atMost(Object.keys(objectAt(encounter.actors, "encounter.actors")).length, MAX_SHIPS, "encounter.actors");
    for (const [key, actor] of Object.entries(encounter.actors)) {
      shipKeyAt(key, "encounter.actors");
      const at = `encounter.actors.${key}`;
      if (objectAt(actor, at).type !== "ship") fail(`${at}: only ships take part in this encounter (type ${show(actor.type)})`);
      only(actor, SHIP_FIELDS, at);
      nameAt(actor.name, `${at}.name`);
      checkBuild(objectAt(actor.build, `${at}.build`), `${at}.build`, entry);
      (actor.build.parts ?? []).forEach((p, i) => nameAt(p.uid, `${at}.build.parts[${i}].uid`));
      only(actor.pools, LOSS_POOLS, `${at}.pools`);
      for (const name of LOSS_POOLS) {
        const pool = only(actor.pools[name], ["cur", "max"], `${at}.pools.${name}`);
        if (pool.max !== null) numberAt(pool.max, `${at}.pools.${name}.max`);
        if (pool.max !== null || pool.cur !== null) numberAt(pool.cur, `${at}.pools.${name}.cur`, 0);
      }
      actor.components = mapped(actor.components, `${at}.components`, (uid, state) => {
        partAt(actor, uid, `${at}.components`);
        return componentEdit(objectAt(state, `${at}.components.${uid}`), `${at}.components.${uid}`);
      });
      actor.statuses = statusList(actor.statuses, entry, `${at}.statuses`);
      actor.counters = mapped(actor.counters, `${at}.counters`, (id, n) => numberAt(n, `${at}.counters.${id}`));
      actor.toggles = mapped(actor.toggles, `${at}.toggles`, (id, on) => toggleOf(id, on, entry, `${at}.toggles`));
      actor.seats = mapped(actor.seats, `${at}.seats`, (seat, holder) => seatOf(seat, holder, entry, `${at}.seats`));
      listAt(actor.generatedUids ?? [], `${at}.generatedUids`);
    }
    encounter.environment = environmentOf(encounter.environment, entry);
    encounter.relations = mapped(encounter.relations ?? {}, "encounter.relations", (key, relation) => relationOf(key, relation, encounter.actors));
  }
  function runOver(encounter, { dslKey, entry }, options = {}) {
    if (encounter?.schemaVersion !== SHIP_ENCOUNTER_VERSION || encounter.kind !== "encounter") fail(`encounter must be a ship encounter (schemaVersion ${SHIP_ENCOUNTER_VERSION}, kind "encounter"); /api/encounter/new makes one`);
    const run = createRun({ ...options, encounter, rules: actorRules(entry, encounter), system: encounter.system });
    readDocument(run.encounter, entry);
    run.encounter.dslKey = dslKey;
    for (const actor of Object.values(run.encounter.actors)) actor.derived = null;
    for (const key of Object.keys(run.encounter.actors)) {
      if (workSpent(run)) break;
      rederive(run, key, NO_EVENT);
    }
    return run;
  }
  var NO_EVENT = { id: null, source: null };
  function derivedFindings(run) {
    const told = /* @__PURE__ */ new Map(), names = /* @__PURE__ */ new Map();
    const nameId = (name) => names.get(name) ?? names.set(name, names.size).get(name);
    for (const [actor, { derived }] of Object.entries(run.encounter.actors)) for (const f of derived?.findings ?? []) {
      if (f.kind === "work_limit") continue;
      if (workSpent(run)) return [...told.values()];
      run.work.n += 1;
      const part = f.uid !== void 0 ? { uid: f.uid } : isPlace(f.partIndex) ? { index: nameId(f.partIndex) } : { name: nameId(f.part) };
      const key = JSON.stringify([actor, f.kind, part, ...[f.field, f.source, f.ref, f.rule].map(nameId)]);
      if (!told.has(key)) told.set(key, { ...f, actor, from: "derived" });
    }
    workSpent(run);
    return [...told.values()];
  }
  function resultOf(run) {
    const derived = derivedFindings(run);
    const { encounter, events, findings, undecided, log, rng } = run;
    return { encounter, events, findings: [...findings, ...derived], undecided, log, rollTrace: rng.trace, unused: rng.unused() };
  }
  function notSpent(work) {
    if (isSpent(work)) fail(`these ships take more than the ${work.max} rules and findings one request may consider (work_limit)`);
  }
  function withUids(given, what, entry) {
    const build = structuredClone(objectAt(given, what));
    checkBuild(build, what, entry);
    const taken = new Set((build.parts ?? []).map((p) => p.uid));
    const generated = {};
    let n = 0;
    for (const part of build.parts ?? []) {
      if (part.uid) continue;
      do
        n += 1;
      while (taken.has(`p${n}`));
      part.uid = `p${n}`;
      generated[part.uid] = part.name ?? null;
    }
    return { build, generated };
  }
  var NEW_FIELDS = ["dsl", "dslKey", "system", "basis", "ships", "environment", "relations"];
  function newShipEncounter(body, { dslKey, entry }, { work = newWork() } = {}) {
    only(body, NEW_FIELDS, "the request");
    const system = systemOf(body.system ?? "rt2");
    const basis = oneOf(body.basis ?? "campaign", BASES, "basis");
    const environment = environmentOf(body.environment, entry);
    const ships = Object.entries(objectAt(body.ships, "ships"));
    if (!ships.length) fail("ships must name at least one ship");
    atMost(ships.length, MAX_SHIPS, "ships");
    const encounter = { schemaVersion: SHIP_ENCOUNTER_VERSION, kind: "encounter", system, basis, round: 1, dslKey, environment, relations: {}, actors: {} };
    const generatedUids = {};
    for (const [key, ship] of ships) {
      shipKeyAt(key, "ships");
      only(ship, ["name", "build", "seats"], `ships.${key}`);
      const { build, generated } = withUids(ship.build, `ships.${key}.build`, entry);
      const name = isBlank2(ship.name) ? key : nameAt(ship.name, `ships.${key}.name`);
      encounter.actors[key] = newShipActor(build, entry, { name, system, houseRules: basis === "campaign", environment, work });
      notSpent(work);
      encounter.actors[key].generatedUids = Object.keys(generated);
      editMap(encounter.actors[key].seats, ship.seats ?? {}, `ships.${key}.seats`, (seat, holder) => seatOf(seat, holder, entry, `ships.${key}.seats`));
      if (Object.keys(generated).length) generatedUids[key] = generated;
    }
    for (const [key, relation] of Object.entries(objectAt(body.relations ?? {}, "relations"))) encounter.relations[key] = relationOf(key, relation, encounter.actors);
    return { dslKey, encounter, generatedUids };
  }
  var poolAt = (e, at) => oneOf(e.pool, LOSS_POOLS, `${at}.pool`);
  var optionalNumber = (x, what, min) => {
    if (!isBlank2(x)) numberAt(x, what, min);
  };
  var optionalDuration = (x, what, min) => {
    if (!isOpenEnded(x)) optionalNumber(x, what, min);
  };
  var optionalText = (x, what) => {
    if (!isBlank2(x) && typeof x !== "string") fail(`${what} must be text (received ${show(x)})`);
  };
  function statusAt(e, at, entry) {
    registeredAt(entry, "status", e.name, `${at}.name`);
    optionalNumber(e.value, `${at}.value`);
    optionalDuration(e.duration, `${at}.duration`, 1);
    if (!isBlank2(e.location) && typeof e.location !== "number") optionalText(e.location, `${at}.location`);
  }
  function tableAt(name, at, entry, row = null) {
    const table = entry.registry.table(nameAt(name, at)) ?? fail(`${at}: unknown table "${name}" (known: ${entry.registry.tables().map((t) => t.name).join(", ") || "none"})`);
    if (!isBlank2(row) && !table.rows.some((r) => r.text.toLowerCase() === String(row).toLowerCase())) fail(`${at}: table "${table.name}" has no row ${show(row)}`);
  }
  var SELECTORS = { chosen: [], this: [], struck: [], random: ["type"], named: ["name"], of_type: ["type"] };
  var EFFECTS = {
    lose: { fields: ["pool", "amount", "cause"], check(e, at, entry) {
      poolAt(e, at);
      numberAt(e.amount, `${at}.amount`, 0);
      if (!isBlank2(e.cause)) registeredAt(entry, "loss_cause", e.cause, `${at}.cause`);
    } },
    restore: { fields: ["pool", "amount"], check(e, at) {
      poolAt(e, at);
      numberAt(e.amount, `${at}.amount`, 0);
    } },
    component: { fields: ["selector", "state", "flag", "on"], check(e, at) {
      const by = oneOf(objectAt(e.selector, `${at}.selector`).by, Object.keys(SELECTORS), `${at}.selector.by`);
      only(e.selector, ["by", ...SELECTORS[by]], `${at}.selector`);
      for (const field of SELECTORS[by]) if (by !== "random" || field in e.selector) nameAt(e.selector[field], `${at}.selector.${field}`);
      if ("state" in e === "flag" in e) fail(`${at} must give either a state or a flag`);
      if ("state" in e) oneOf(e.state, COMPONENT_STATES, `${at}.state`);
      else oneOf(e.flag, Object.keys(FLAG_FIELDS), `${at}.flag`);
      if ("state" in e ? "on" in e : typeof e.on !== "boolean") fail(`${at}.on must be true or false, and goes with a flag`);
    } },
    status: { fields: ["name", "value", "duration", "location", "reason"], check(e, at, entry) {
      statusAt(e, at, entry);
      optionalText(e.reason, `${at}.reason`);
    } },
    clear_status: { fields: ["name"], check(e, at, entry) {
      registeredAt(entry, "status", e.name, `${at}.name`);
    } },
    counter: { fields: ["name", "op", "value"], check(e, at, entry) {
      const known = (entry.registers?.counter ?? []).map((c) => c.id);
      if (!known.includes(e.name)) fail(`${at}.name: ${show(e.name)} is not a registered counter (known: ${known.join(", ") || "none"})`);
      if ("op" in e) oneOf(e.op, ["=", "+="], `${at}.op`);
      numberAt(e.value, `${at}.value`);
    } },
    table: { fields: ["table", "value", "area", "row"], check(e, at, entry) {
      tableAt(e.table, `${at}.table`, entry, e.row);
      optionalNumber(e.value, `${at}.value`);
      optionalNumber(e.area, `${at}.area`);
    } },
    test: { fields: ["characteristic", "value", "onFail", "onFailRollTable", "onFailApply"], check(e, at, entry) {
      registeredAt(entry, "skill", e.characteristic, `${at}.characteristic`);
      optionalNumber(e.value, `${at}.value`);
      optionalText(e.onFail, `${at}.onFail`);
      if (!isBlank2(e.onFailRollTable)) tableAt(e.onFailRollTable, `${at}.onFailRollTable`, entry);
      if (!isBlank2(e.onFailApply)) statusAt(only(e.onFailApply, ["name", "value", "duration", "location"], `${at}.onFailApply`), `${at}.onFailApply`, entry);
    } }
  };
  var EFFECT_RECORDS = Object.keys(EFFECTS);
  var STATEMENT = "apply";
  function readEffect(given, at, entry) {
    if (typeof given === "string") {
      const asRule = (check2) => {
        try {
          return check2();
        } catch (err) {
          return fail(`${at} (${given}): ${err.message}`);
        }
      };
      const registers = new Registers().add({ registers: Object.entries(entry.registers ?? {}).map(([kind2, entries]) => ({ kind: kind2, entries })) });
      const { action, rule } = asRule(() => {
        const action2 = parseEffect(given);
        const rule2 = { type: "Rule", kind: "ship", name: STATEMENT, on: CHECKPOINTS.UPKEEP_ROUND_END, branches: [{ when: null, actions: [action2] }], line: 1, col: 1 };
        compileRule(rule2, null, registers);
        return { action: action2, rule: rule2 };
      });
      if (action.action === "roll_on") tableAt(action.table, at, entry, action.row);
      if (action.onFailRollTable) tableAt(action.onFailRollTable, at, entry);
      asRule(() => checkPlayNames({ rules: [rule] }, registers, { tables: entry.registry.tables().map((t) => t.name) }));
      return (run, key, opts) => applyStatement(run, key, action, STATEMENT, opts);
    }
    const { kind } = objectAt(given, at);
    const how = (typeof kind === "string" ? own(EFFECTS, kind) : null) ?? fail(`${at}: unknown kind of effect ${show(kind)} (one of: ${EFFECT_RECORDS.join(", ")})`);
    only(given, ["kind", ...how.fields], at);
    how.check(given, at, entry);
    return (run, key, opts) => applyEffect(run, key, structuredClone(given), opts);
  }
  function inputsOf(given, actor) {
    const inputs = only(given ?? {}, ["component", "seatTarget"], "inputs");
    if (!isBlank2(inputs.component)) partAt(actor, inputs.component, "inputs.component");
    optionalNumber(inputs.seatTarget, "inputs.seatTarget");
    return { ...inputs };
  }
  function partAt(actor, uid, what) {
    const parts = (actor.build.parts ?? []).filter((p) => !p.isHull);
    return parts.find((p) => p.uid === uid) ?? fail(`${what}: '${actor.name}' has no component ${show(uid)} (known: ${parts.map((p) => p.uid).join(", ")})`);
  }
  function relationGiven(given, source, actorKey) {
    if (isBlank2(given)) return null;
    if (source === null || source === actorKey) fail("relation needs a source: another ship, whose key goes in `source`");
    const { distance, arc } = only(given, ["distance", "arc"], "relation");
    if (!isBlank2(distance)) numberAt(distance, "relation.distance", 0);
    if (!isBlank2(arc)) oneOf(arc, RELATION_ARCS, "relation.arc");
    return { ...isBlank2(distance) ? {} : { range: distance }, ...isBlank2(arc) ? {} : { arc } };
  }
  var APPLY_FIELDS = ["encounter", "actor", "source", "relation", "effects", "inputs", "dsl", "forcedRolls", "seed"];
  function applyToShip(body, rules, rng, { work } = {}) {
    only(body, APPLY_FIELDS, "the request");
    atMost(listAt(body.effects, "effects").length, MAX_EFFECTS, "effects");
    const run = runOver(body.encounter, rules, { rng, work });
    run.inputs = inputsOf(body.inputs, actorAt(run.encounter, body.actor));
    const source = sourceOf(body.source, run.encounter);
    run.relation = relationGiven(body.relation, source, body.actor);
    const effects = body.effects.map((e, i) => readEffect(e, `effects[${i}]`, rules.entry));
    startBudget(run);
    for (const apply of effects) {
      if (budgetSpent(run)) break;
      apply(run, body.actor, { source });
    }
    return resultOf(run);
  }
  function editMap(map, edits, what, read) {
    for (const [key, value] of Object.entries(objectAt(edits, what))) {
      if (value === null) delete map[key];
      else Object.defineProperty(map, key, { value: read(key, value), enumerable: true, configurable: true, writable: true });
    }
  }
  function componentEdit(given, what) {
    if (given === null) return Object.fromEntries(PART_FIELDS.map((f) => [f, f === "state" ? "intact" : false]));
    const out = {};
    for (const [field, value] of Object.entries(only(given, ["state", ...new Set(Object.entries(FLAG_FIELDS).flat())], what))) {
      if (field === "state") oneOf(value, COMPONENT_STATES, `${what}.state`);
      else if (typeof value !== "boolean") fail(`${what}.${field} must be true or false (received ${show(value)})`);
      out[own(FLAG_FIELDS, field) ?? field] = value;
    }
    return out;
  }
  function statusList(given, entry, what = "statuses") {
    const seen = /* @__PURE__ */ new Set();
    return listAt(given, what).map((s, i) => {
      const at = `${what}[${i}]`;
      const { name, severity = null, duration = null, location, decay } = only(s, ["name", "severity", "duration", "location", "decay"], at);
      statusAt({ name, location }, at, entry);
      optionalDuration(duration, `${at}.duration`);
      optionalNumber(severity, `${at}.severity`);
      optionalNumber(decay, `${at}.decay`, 0);
      if (seen.has(normName(name))) fail(`${at}: "${name}" is listed twice`);
      seen.add(normName(name));
      return { name, severity, duration, ...isBlank2(location) ? {} : { location }, ...isBlank2(decay) ? {} : { decay } };
    });
  }
  function replaceBuild(run, key, given, entry) {
    const actor = run.encounter.actors[key];
    const { build, generated } = withUids(given, "build", entry);
    const { system, basis, environment } = run.encounter;
    const fresh = newShipActor(build, entry, { name: actor.name, system, houseRules: basis === "campaign", environment, work: run.work });
    notSpent(run.work);
    actor.build = fresh.build;
    const aboard = new Set((build.parts ?? []).map((p) => p.uid).filter((uid) => !Object.hasOwn(generated, uid) && !actor.generatedUids?.includes(uid)));
    actor.generatedUids = Object.keys(generated);
    actor.components = Object.fromEntries(Object.entries(actor.components).filter(([uid]) => aboard.has(uid)));
    for (const pool of LOSS_POOLS) if (actor.pools[pool].cur === null || fresh.pools[pool].max === null) actor.pools[pool] = fresh.pools[pool];
    return generated;
  }
  var ACTOR_FIELDS = ["build", "toggles", "seats", "components", "pools", "statuses"];
  var SET_FIELDS = ["encounter", "relations", "environment", "actor", ...ACTOR_FIELDS, "dsl"];
  function setShipEncounter(body, rules, { work } = {}) {
    only(body, SET_FIELDS, "the request");
    const { entry } = rules;
    const run = runOver(body.encounter, rules, { work });
    notSpent(run.work);
    const { encounter } = run;
    const given = (field) => body[field] !== void 0;
    let generated = null;
    if (given("relations")) editMap(encounter.relations, body.relations, "relations", (key, r) => relationOf(key, r, encounter.actors));
    if (given("environment")) encounter.environment = environmentOf(body.environment, entry);
    const stale = new Set(given("environment") ? Object.keys(encounter.actors) : []);
    const edits = ACTOR_FIELDS.filter(given);
    if (edits.length && !given("actor")) fail(`actor must name the ship whose ${edits.join(", ")} to set`);
    const actor = given("actor") ? actorAt(encounter, body.actor) : null;
    if (edits.some((field) => field !== "seats" && field !== "pools")) stale.add(body.actor);
    if (given("build")) generated = replaceBuild(run, body.actor, body.build, entry);
    if (given("toggles")) editMap(actor.toggles, body.toggles, "toggles", (id, on) => toggleOf(id, on, entry, "toggles"));
    if (given("components")) for (const [uid, edit] of Object.entries(objectAt(body.components, "components"))) {
      partAt(actor, uid, "components");
      actor.components[uid] = { ...own(actor.components, uid), ...componentEdit(edit, `components.${uid}`) };
    }
    if (given("statuses")) actor.statuses = statusList(body.statuses, entry);
    for (const key of stale) {
      rederive(run, key, NO_EVENT);
      notSpent(run.work);
    }
    if (given("seats")) editMap(actor.seats, body.seats, "seats", (seat, holder) => seatOf(seat, holder, entry, "seats"));
    if (given("pools")) for (const [name, edit] of Object.entries(only(body.pools, LOSS_POOLS, "pools"))) {
      const pool = actor.pools[name];
      const cur = numberAt(isObject(edit) ? only(edit, ["cur"], `pools.${name}`).cur : edit, `pools.${name}`, 0);
      if (pool.max !== null && cur > pool.max) fail(`pools.${name}: ${cur} is above the ship's maximum of ${pool.max}`);
      pool.cur = cur;
    }
    return { encounter, events: run.events, ...generated && Object.keys(generated).length ? { generatedUids: { [body.actor]: generated } } : {} };
  }
  function ageStatuses(run, key, held) {
    const actor = run.encounter.actors[key];
    const record = (kind, fields) => recordEvent(run, key, kind, fields, { source: null, parent: null });
    let last = null, changed = false;
    actor.statuses = actor.statuses.filter((s) => {
      if (!held.has(s)) return true;
      if (typeof s.duration === "number") {
        changed = true;
        s.duration -= 1;
        if (s.duration <= 0) {
          last = record("expired", { name: s.name, reason: "duration" });
          return false;
        }
      }
      if (typeof s.decay === "number" && s.decay > 0 && typeof s.severity === "number") {
        changed = true;
        const before = s.severity;
        s.severity -= s.decay;
        if (s.severity <= 0) {
          last = record("expired", { name: s.name, reason: "decay" });
          return false;
        }
        last = record("decayed", { name: s.name, before, after: s.severity });
      }
      return true;
    });
    if (changed) rederive(run, key, last ?? NO_EVENT);
  }
  function resetCounters(run, key) {
    const { counters } = run.encounter.actors[key];
    for (const { id, reset } of run.rules.registers?.counter ?? []) {
      const before = reset === "round" ? own(counters, id) : 0;
      if (!before) continue;
      counters[id] = 0;
      recordEvent(run, key, "counter_reset", { name: id, before, after: 0 }, { source: null, parent: null });
    }
  }
  var TICK_FIELDS = ["encounter", "phase", "source", "dsl", "forcedRolls", "seed"];
  function tickShipEncounter(body, rules, rng, { work } = {}) {
    only(body, TICK_FIELDS, "the request");
    if (!isBlank2(body.phase) && body.phase !== "ROUND_END") fail(`phase ${show(body.phase)}: a ship encounter ticks a whole round (leave phase out, or send ROUND_END)`);
    const run = runOver(body.encounter, rules, { rng, work, maxEvents: MAX_TICK_EVENTS });
    const ships = Object.keys(run.encounter.actors);
    const source = sourceOf(body.source, run.encounter);
    const held = new Set(Object.values(run.encounter.actors).flatMap((actor) => actor.statuses));
    const step = (checkpoint) => {
      for (const key of ships) if (!runSpent(run)) runUpkeep(run, checkpoint, key, { source });
    };
    step(CHECKPOINTS.UPKEEP_ROUND_END);
    step(CHECKPOINTS.UPKEEP_TURN_END);
    if (workSpent(run) || run.stopped) return resultOf(run);
    for (const key of ships) {
      ageStatuses(run, key, held);
      resetCounters(run, key);
      if (workSpent(run)) return resultOf(run);
    }
    run.encounter.round += 1;
    step(CHECKPOINTS.UPKEEP_ROUND_START);
    step(CHECKPOINTS.UPKEEP_TURN_START);
    return resultOf(run);
  }

  // api/lib/scenario.mjs
  var SCENARIO_SCHEMA = "ship-scenario/1";
  var MAX_SCENARIO_STEPS = 200;
  var MAX_SCENARIO_EVENTS = 2e4;
  var MAX_PATH_VISITS = 1e6;
  var MAX_EXPECTED = 200;
  var MAX_PATH = 200;
  var MAX_SEGMENTS = 20;
  var MAX_FAILURES = 50;
  var FIELDS = ["schema", "title", "cites", "system", "basis", "rules", "ships", "setup", "steps"];
  var STEPS = { set: ["set"], apply: ["apply", "effects", "source", "relation", "inputs", "dice", "expect"], tick: ["tick", "source", "dice", "expect"] };
  var LISTS = ["events", "fired", "not_fired", "findings"];
  var isObject2 = (x) => x !== null && typeof x === "object";
  var cut = (text, most = 100) => text.length > most ? `${text.slice(0, most)}\u2026` : text;
  function keysOf(x, lists) {
    if (!lists.has(x)) lists.set(x, Object.keys(x));
    return lists.get(x);
  }
  function jsonStart(x, room, lists) {
    if (typeof x === "string") return JSON.stringify(x.slice(0, room + 1));
    if (!isObject2(x)) return JSON.stringify(x) ?? String(x);
    const [open, close] = Array.isArray(x) ? "[]" : "{}";
    let out = open;
    for (const key of keysOf(x, lists)) {
      if (out.length > room) break;
      out += `${out === open ? "" : ","}${Array.isArray(x) ? "" : `${jsonStart(key, room, lists)}:`}`;
      out += jsonStart(x[key], Math.max(0, room - out.length), lists);
    }
    return out + close;
  }
  var show2 = (x, lists = /* @__PURE__ */ new WeakMap()) => cut(jsonStart(x, 200, lists), 200);
  var notEmpty = (x, what) => {
    if (!Object.keys(x).length) fail(`${what} is empty and checks nothing`);
  };
  function textsAt(given, what) {
    listAt(given, what).forEach((x, i) => {
      if (typeof x !== "string") fail(`${what}[${i}] must be text (received ${show2(x)})`);
    });
    return given;
  }
  function checkDice(dice, what) {
    for (const [label, faces] of Object.entries(objectAt(dice, what))) {
      const at = `${what}.${label}`;
      if (Array.isArray(faces) && !faces.length) fail(`${at} is empty`);
      for (const [i, face] of [faces].flat().entries()) {
        if (!Number.isInteger(face) || face < 1) fail(`${at}${Array.isArray(faces) ? `[${i}]` : ""} must be a whole number, 1 or more (received ${show2(face)})`);
      }
    }
  }
  function checkExpect(expect, what) {
    objectAt(expect, what);
    for (const field of LISTS) {
      if (expect[field] === void 0) continue;
      const at = `${what}.${field}`;
      notEmpty(listAt(expect[field], at), at);
      atMost(expect[field].length, MAX_EXPECTED, at);
      expect[field].forEach((x, i) => {
        if (field === "events") notEmpty(objectAt(x, `${at}[${i}]`), `${at}[${i}]`);
        else nameAt(x, `${at}[${i}]`);
      });
    }
    const paths = Object.keys(expect).filter((key) => !LISTS.includes(key));
    if (paths.length > MAX_EXPECTED) fail(`${what} has ${paths.length} paths (at most ${MAX_EXPECTED})`);
    for (const path of paths) {
      if (path.length > MAX_PATH) fail(`${what}: the path "${cut(path)}" has ${path.length} characters (at most ${MAX_PATH})`);
      const n = path.split(".").length;
      if (n > MAX_SEGMENTS) fail(`${what}: the path "${cut(path)}" has ${n} segments (at most ${MAX_SEGMENTS})`);
    }
  }
  function checkStep(step, what) {
    const kinds = Object.keys(STEPS).filter((kind2) => kind2 in objectAt(step, what));
    if (kinds.length !== 1) fail(`${what} must be one of ${Object.keys(STEPS).join(", ")} (received the fields: ${Object.keys(step).join(", ")})`);
    const [kind] = kinds;
    only(step, STEPS[kind], what);
    if (kind === "set") {
      for (const field of ["encounter", "dsl"]) if (field in objectAt(step.set, `${what}.set`)) fail(`${what}.set cannot hold '${field}'`);
    }
    if (kind === "apply") {
      nameAt(step.apply, `${what}.apply`);
      listAt(step.effects, `${what}.effects`);
    }
    if (kind === "tick" && step.tick !== true) fail(`${what}.tick must be true (received ${show2(step.tick)})`);
    if (step.dice !== void 0) checkDice(step.dice, `${what}.dice`);
    if (step.expect !== void 0) checkExpect(step.expect, `${what}.expect`);
  }
  function checkScenario(scenario) {
    objectAt(scenario, "scenario");
    if (scenario.schema !== SCENARIO_SCHEMA) fail(`scenario.schema: unknown schema ${show2(scenario.schema)} (this engine runs ${SCENARIO_SCHEMA})`);
    only(scenario, FIELDS, "scenario");
    nameAt(scenario.title, "scenario.title");
    listAt(scenario.cites, "scenario.cites").forEach((x, i) => nameAt(x, `scenario.cites[${i}]`));
    textsAt(scenario.rules, "scenario.rules");
    objectAt(scenario.ships, "scenario.ships");
    const n = ["setup", "steps"].reduce((sum, list) => sum + listAt(scenario[list], `scenario.${list}`).length, 0);
    if (n > MAX_SCENARIO_STEPS) fail(`scenario has ${n} steps, the setup included (at most ${MAX_SCENARIO_STEPS})`);
    for (const list of ["setup", "steps"]) scenario[list].forEach((step, i) => checkStep(step, `scenario.${list}[${i}]`));
  }
  function matches(expected, actual, partly, lists) {
    if (!isObject2(expected) || !isObject2(actual)) return expected === actual;
    if (Array.isArray(expected) !== Array.isArray(actual)) return false;
    const keys = keysOf(expected, lists);
    if ((!partly || Array.isArray(expected)) && keys.length !== keysOf(actual, lists).length) return false;
    return keys.every((key) => Object.hasOwn(actual, key) && matches(expected[key], actual[key], partly, lists));
  }
  function valueAt(node, path, visits) {
    if (!isObject2(node) || visits.spent) return null;
    if (visits.n >= MAX_PATH_VISITS) {
      visits.spent = true;
      return null;
    }
    visits.n += 1;
    for (let end = path.length; end >= 0; end = end > 0 ? path.lastIndexOf(".", end - 1) : -1) {
      const key = path.slice(0, end);
      if (!Object.hasOwn(node, key)) continue;
      const found = end < path.length ? valueAt(node[key], path.slice(end + 1), visits) : node[key] === void 0 ? null : { value: node[key] };
      if (found) return found;
    }
    return null;
  }
  var inEncounter = (encounter, path, visits) => valueAt(encounter.actors, path, visits) ?? valueAt(encounter, path, visits);
  function pathFailures(paths, encounter, { visits, lists }) {
    const out = [];
    for (const [path, want] of Object.entries(paths)) {
      const at = inEncounter(encounter, path, visits);
      if (visits.spent) break;
      if (!at) out.push(`${path}: no such path in the encounter`);
      else if (!matches(want, at.value, false, lists)) out.push(`${path}: expected ${show2(want, lists)}, got ${show2(at.value, lists)}`);
    }
    return out;
  }
  function eventFailures(expected, events, lists) {
    const out = [];
    let from = 0;
    for (const [i, want] of expected.entries()) {
      const at = events.findIndex((e, k) => k >= from && matches(want, e, true, lists));
      if (at < 0) out.push(`events[${i}]: no event ${from ? `after ${events[from - 1].id} ` : ""}matches ${show2(want, lists)}`);
      else from = at + 1;
    }
    return out;
  }
  function rulesInPlay(dslKey) {
    const ids = /* @__PURE__ */ new Map(), names = /* @__PURE__ */ new Set();
    for (const e of effectsForPhase(shipRuleSet(dslKey).registry.all(), "PLAY", { untagged: true })) {
      if (!/^(ship_change|upkeep)\./.test(e.checkpoint)) continue;
      names.add(e.name);
      for (const name of [e.name, e.ruleId, e.qualifiedId]) ids.set(name, (ids.get(name) ?? /* @__PURE__ */ new Set()).add(e.qualifiedId));
    }
    const known = [...names].slice(0, 20).map((name) => cut(name)).join(", ") || "none";
    return { ids, known: names.size > 20 ? `${known} \u2026 and ${names.size - 20} more` : known };
  }
  function firedFailures(field, names, inPlay, ran) {
    return names.flatMap((name) => {
      const ids = inPlay.ids.get(name);
      if (!ids) return [`${field}: no rule in play is named "${cut(name)}" (known: ${inPlay.known})`];
      const fired = [...ids].some((id) => ran.has(id));
      if (fired === (field === "fired")) return [];
      return [`${field}: "${cut(name)}" ${fired ? "fired" : "did not fire"}`];
    });
  }
  function check({ events: wanted = [], fired = [], not_fired = [], findings = [], ...paths }, { encounter, events, log, findings: found }, inPlay, run) {
    const kinds = new Set(found.map((f) => f.kind)), ran = new Set(log.map((entry) => entry.rule));
    return {
      checked: wanted.length + fired.length + not_fired.length + findings.length + Object.keys(paths).length,
      failures: [
        ...eventFailures(wanted, events, run.lists),
        ...firedFailures("fired", fired, inPlay, ran),
        ...firedFailures("not_fired", not_fired, inPlay, ran),
        ...findings.filter((kind) => !kinds.has(kind)).map((kind) => `findings: no "${cut(kind)}" (found: ${[...kinds].join(", ") || "none"})`),
        ...pathFailures(paths, encounter, run)
      ]
    };
  }
  function firstOf(failures) {
    const more = failures.length - MAX_FAILURES;
    return more > 0 ? [...failures.slice(0, MAX_FAILURES), `\u2026 and ${more} more failure${more === 1 ? "" : "s"}`] : failures;
  }
  function requestOf(step, encounter, seed) {
    if ("set" in step) return ["/api/encounter/set", { ...step.set, encounter }];
    const { source, relation, inputs, effects, dice } = step;
    const common = { encounter, source, forcedRolls: dice ?? {}, seed };
    return "tick" in step ? ["/api/encounter/tick", common] : ["/api/encounter/apply", { ...common, actor: step.apply, effects, relation, inputs }];
  }
  function takeFaces(left, rollTrace) {
    for (const { label } of rollTrace) if (own(left, label)) left[label].shift();
    for (const label of Object.keys(left)) if (!left[label].length) delete left[label];
  }
  function runScenario(scenario, { rules = [], detail, dice = {}, rulesRan = false, maxWork = MAX_RUN_WORK } = {}) {
    if (detail !== void 0 && detail !== "full") fail(`detail: unknown value ${show2(detail)} ("full", or left out)`);
    checkScenario(scenario);
    checkDice(dice, "dice");
    const forced = Object.fromEntries(Object.entries(dice).map(([label, faces]) => [label, [faces].flat()]));
    const { title, system, basis, ships } = scenario;
    const begun = dispatch("POST", "/api/encounter/new", { dsl: [...textsAt(rules, "rules"), ...scenario.rules], ships, system, basis });
    if (begun.status !== 200) fail(begun.body.error);
    let { encounter } = begun.body;
    const inPlay = rulesInPlay(begun.body.dslKey);
    const out = { title, ok: false, expectations: 0, noExpectations: false, pathVisits: 0, failures: [], setup: [], steps: [] };
    const run = { visits: { n: 0, spent: false }, lists: /* @__PURE__ */ new WeakMap() }, work = newWork(maxWork);
    let total = 0, failed = false;
    const todo = ["setup", "steps"].flatMap((list) => scenario[list].map((step, index) => ({ list, step, index })));
    for (const [n, { list, step, index }] of todo.entries()) {
      const { status, body } = dispatch("POST", ...requestOf("set" in step ? step : { dice: forced, ...step }, encounter, n + 1), { work });
      const refused = status !== 200;
      const answer = { encounter, events: [], findings: [], undecided: [], log: [], rollTrace: [], unused: [], ...refused ? {} : body };
      ({ encounter } = answer);
      const { events, findings, undecided, rollTrace } = answer;
      const unused = step.dice ? answer.unused : [];
      if (!step.dice) takeFaces(forced, rollTrace);
      total += events.length;
      const over = total > MAX_SCENARIO_EVENTS;
      const overworked = work.n >= work.max;
      const met = refused ? { failures: [`refused: ${body.error}`], checked: 0 } : check(step.expect ?? {}, answer, inPlay, run);
      const failures = firstOf([
        ...over ? [`the scenario has ${total} events, more than the ${MAX_SCENARIO_EVENTS} it may have`] : [],
        ...run.visits.spent ? [`the paths of the scenario led through more than the ${MAX_PATH_VISITS} nodes they may visit`] : [],
        ...overworked ? [`the scenario has used up the ${work.max} rules, log entries and findings its steps may take together (work_limit)`] : [],
        ...met.failures,
        ...unused.map((label) => `unused forced die: ${cut(label)}`)
      ]);
      out.expectations += met.checked;
      out.failures.push(...failures.map((f) => `${list}[${index}]: ${f}`));
      out.pathVisits = run.visits.n;
      const stops = refused || over || overworked || run.visits.spent;
      const shown = detail === "full" || stops || n === todo.length - 1 || failures.length > 0 && !failed;
      failed || (failed = failures.length > 0);
      out[list].push({
        index,
        ok: !failures.length,
        failures,
        events,
        findings,
        undecided,
        unused,
        rollTrace,
        ...shown ? { encounter } : {},
        ...rulesRan ? { fired: [...new Set(answer.log.flatMap((entry) => entry.rule ?? []))] } : {}
      });
      if (!stops) continue;
      const left = todo.length - n - 1;
      if (left) out.failures.push(left === 1 ? "1 later step was not run" : `${left} later steps were not run`);
      return out;
    }
    out.failures.push(...Object.keys(forced).map((label) => `unused forced die: ${cut(label)}`));
    out.noExpectations = !out.expectations;
    if (out.noExpectations) out.failures.push("the scenario has no expectations: nothing was checked");
    out.ok = !out.failures.length;
    return out;
  }
  function scenarioRoute(body) {
    const { scenario, rules, detail } = only(body, ["scenario", "rules", "detail"], "the request");
    return runScenario(scenario, { rules, detail });
  }

  // api/lib/api-router.mjs
  function specListsFor(body) {
    if (typeof body?.customRules !== "string" || !body.customRules.trim()) return specLists;
    try {
      return compileSpecLists(body.customRules, specLists);
    } catch {
      return specLists;
    }
  }
  var GET = {
    "/api/weapons": () => weaponsJson,
    "/api/options": () => ({
      actions: Object.entries(COMBAT_ACTIONS).map(([name, a]) => ({ name, ...a })),
      rangeBands: RANGE_BANDS,
      aimModes: AIM_MODES,
      hitLocations: HIT_LOCATIONS,
      firingModes: FIRING_MODES,
      // Phase 6: psyker classes (push caps, Table 6–1) + psychic attack modes (p.198)
      psykerClasses: psykerClassList(),
      psychicAttackModes: Object.entries(PSYCHIC_ATTACK_MODES).map(([id, m]) => ({ id, label: m.label, note: m.note }))
    }),
    // Campaign preset roster (CHARACTER_MODEL.md §6b) — full documents included
    // (the roster is small); generated by `npm run import:campaign`.
    "/api/characters": () => ({ characters: CHARACTER_ROSTER }),
    "/api/rules": () => ({
      talents: availableTalents,
      traits: availableTraits,
      conditions: availableConditions,
      circumstances: availableCircumstances,
      configurations: availableConfigurations,
      actions: availableActionNames,
      statuses: availableConditions,
      // back-compat alias
      qualities: availableQualities,
      valued: availableValued,
      // names that take a numeric severity/level variable
      specLists
      // specialization sets (spec_list declarations)
    }),
    "/api/dsl-docs": () => DSL_DOCS,
    "/api/rules/source": () => ({ builtins: builtinSources, rules: builtinRules }),
    // Chargen data pack (Task CB-1): prose-stripped corpus snapshot for the
    // Builder — aptitudes, cost tables, homeworlds/backgrounds/roles,
    // talent/skill/trait catalogs with refs. Regenerate: npm run sync:chargen.
    "/api/chargen/pack": () => CHARGEN_PACK,
    // Sourcebook prose overlay (ST-1, decision D-N): the full verbatim-text map
    // when the git-ignored overlay module is present (local builds), else
    // { available:false } — the public Pages deployment and fresh clones show
    // citations only. See api/lib/prose.mjs for where the overlay lives; this
    // comment deliberately does not name the file, because esbuild carries it
    // into docs/ and the D-N guard scans the built site for that name.
    // Async: this is the ONE route whose handler returns a promise (dispatch
    // resolves it — see below).
    "/api/prose": () => loadProseOverlay(),
    // Character schema v1 (Phase 2): the field reference + an empty template.
    "/api/character/schema": () => ({
      version: CHARACTER_SCHEMA_VERSION,
      fields: CHARACTER_FIELDS,
      template: emptyCharacter()
    })
  };
  var SHIP_RULES = /* @__PURE__ */ new Map();
  var shipRuleSet = (dslKey) => SHIP_RULES.get(dslKey);
  var shipSeq = 0;
  var fnv = (str2) => {
    let h = 0xcbf29ce484222325n;
    for (let i = 0; i < str2.length; i++) {
      h ^= BigInt(str2.charCodeAt(i));
      h = h * 0x100000001b3n & 0xffffffffffffffffn;
    }
    return h.toString(16).padStart(16, "0");
  };
  function shipRules(body) {
    if (Array.isArray(body.dsl)) {
      const text = body.dsl.join("\0");
      for (const [k, e] of SHIP_RULES) if (e.text === text) return keptRules(k, e);
      const key = `${fnv(text)}-${(++shipSeq).toString(36)}`;
      const registry = new Registry();
      const { programs, registers } = compileRegisters(body.dsl.map(String));
      const effects = programs.flatMap((p) => compile(p, { registers }));
      const tables = programs.flatMap((p) => p.tables).map((t) => t.name);
      for (const p of programs) checkPlayNames(p, registers, { tables });
      const reps = effects.flatMap((e) => (Array.isArray(e.replaces) ? e.replaces : e.replaces ? [e.replaces] : []).map((id) => [id, e.ref ?? null]));
      const gone = (e) => reps.some(([id, ref]) => (id === e.qualifiedId || id === e.ruleId) && (ref === null || ref === e.ref));
      registry.addAll(effects.filter((e) => !gone(e)));
      registry.addTables(programs.flatMap(compileTables));
      SHIP_RULES.set(key, { text, registry, index: indexShipRules(registry), registers: registers.toJSON(), names: playNames(body.dsl.map(String), registers.toJSON()), actions: programs.flatMap((p) => compileActions(p, { fallback: "rt1" })) });
      while (SHIP_RULES.size > 4) SHIP_RULES.delete(SHIP_RULES.keys().next().value);
      return [key, SHIP_RULES.get(key)];
    }
    const hit = SHIP_RULES.get(String(body.dslKey ?? ""));
    if (!hit) throw new Error("unknown dslKey: send the rules again as dsl: [texts]");
    return keptRules(String(body.dslKey), hit);
  }
  function keptRules(key, entry) {
    SHIP_RULES.delete(key);
    SHIP_RULES.set(key, entry);
    return [key, entry];
  }
  var MAX_SHIP_ENTRIES = 500;
  function checkShipSize(ship, name = "ship") {
    for (const field of ["parts", "modifierSources"]) {
      const n = ship?.[field]?.length;
      if (n > MAX_SHIP_ENTRIES) throw new Error(`${name}.${field} has ${n} entries (at most ${MAX_SHIP_ENTRIES})`);
    }
  }
  function shipRoute(body) {
    checkShipSize(body.ship);
    const [dslKey, { registry, index }] = shipRules(body);
    if (!body.ship || typeof body.ship !== "object") {
      const registers = SHIP_RULES.get(dslKey)?.registers;
      return { dslKey, ...registers && Object.keys(registers).length ? { registers } : {} };
    }
    const r = buildShip(registry, body.ship, { index, system: body.system ?? "rt1", conditional: !!body.conditional });
    delete r.log;
    return { dslKey, ...r };
  }
  function checkDsl({ dsl }) {
    if (dsl !== void 0 && !(Array.isArray(dsl) && dsl.every((text) => typeof text === "string"))) throw new Error("dsl must be an array of rule texts");
  }
  function encounterRules(body) {
    checkDsl(body);
    for (const [key, actor] of Object.entries(body.encounter?.actors ?? {})) checkShipSize(actor?.build, `encounter.actors.${key}.build`);
    checkShipSize(body.build, "build");
    const [dslKey, entry] = shipRules({ dsl: body.dsl, dslKey: body.encounter?.dslKey });
    return { dslKey, entry };
  }
  var POST = {
    "/api/ship": (body) => shipRoute(body),
    // A ship action (R5, 2026-12-22): { dsl|dslKey, ship, action: "Extended Repairs", inputs: {…} } -> the RT
    // procedure's result, with the ship's `declare action_modifier` bonuses for that action.
    "/api/ship/action": (body) => {
      checkShipSize(body.ship);
      const [dslKey, { registry, index }] = shipRules(body);
      const system = body.system ?? "rt1";
      const proc = policyFor(system).ship?.actions?.[String(body.action ?? "")];
      if (!proc) throw new Error(`no procedure for the ship action "${body.action}" (system ${system})`);
      const facts = body.ship?.facts ?? shipFacts(registry, body.ship ?? {}, { index, system });
      const mods = facts.actionModifiers.filter((m) => m.action === body.action);
      return { dslKey, ...proc(body.inputs ?? {}, mods) };
    },
    // Generic test through the test.* pipeline (Phase 3): rules gated on
    // test_name / talents / conditions apply; response stays flat (v1 shape)
    // plus `effects`. customRules/disabledRules select the rule layers.
    // Chargen/advancement (Task CB-2): pure advancement.mjs over the chargen
    // pack; doc migrated at the boundary (schema contract). Same code path the
    // Foundry sheet's XP-spend will call through the VM bundle.
    "/api/chargen/advances": (body) => {
      const doc = migrateCharacter(body.doc ?? body.character ?? {});
      return {
        advances: listAvailableAdvances(
          doc,
          CHARGEN_PACK,
          { includeHeld: !!body.includeHeld, specLists: specListsFor(body) }
        ),
        xp: xpSummary(doc)
      };
    },
    "/api/chargen/advance": (body) => {
      const doc = migrateCharacter(body.doc ?? {});
      const { doc: next, entry } = applyAdvance(
        doc,
        CHARGEN_PACK,
        body.advance ?? {},
        { confirmed: !!body.confirmed, override: !!body.override, source: body.source }
      );
      return { doc: next, entry, xp: xpSummary(next) };
    },
    // 0-XP additions outside the purchase rules (EA instant changes come via
    // /advance; this is the GM/override door): ledger records the source note.
    "/api/chargen/grant": (body) => {
      const doc = migrateCharacter(body.doc ?? {});
      const { doc: next, entry } = applyGrant(doc, CHARGEN_PACK, body.grant ?? {}, { source: body.source ?? "grant" });
      return { doc: next, entry, xp: xpSummary(next) };
    },
    // Table 2-9 Divination (creation Stage 5): applies the rolled row's
    // mechanical effects (0-XP, sourced) and returns the row identity +
    // citation; text stays overlay-side (D-N).
    "/api/chargen/divination": (body) => {
      const doc = migrateCharacter(body.doc ?? {});
      const { doc: next, entries, pendingChoices, manual, row } = applyDivination(
        doc,
        CHARGEN_PACK,
        { roll: body.roll, choices: body.choices ?? {}, source: body.source }
      );
      return {
        doc: next,
        entries,
        pendingChoices,
        manual,
        range: row.range,
        ref: row.ref,
        citation: row.citation,
        xp: xpSummary(next)
      };
    },
    // Re-buy a recorded ledger against a re-derived doc at current prices —
    // the Builder's propagation path when an earlier creation step changes.
    "/api/chargen/replay": (body) => {
      const doc = migrateCharacter(body.doc ?? {});
      const { doc: next, conflicts } = replayPurchases(doc, CHARGEN_PACK, body.entries ?? []);
      return { doc: next, conflicts, xp: xpSummary(next) };
    },
    "/api/chargen/origin": (body) => {
      const doc = migrateCharacter(body.doc ?? {});
      return applyOrigin(doc, CHARGEN_PACK, { ...body, specLists: specListsFor(body) });
    },
    "/api/chargen/validate": (body) => {
      const doc = migrateCharacter(body.doc ?? {});
      return {
        ...validateBuild(doc, CHARGEN_PACK),
        creation: validateCreation(doc, CHARGEN_PACK),
        xp: xpSummary(doc)
      };
    },
    // forcedRolls: caller-supplied die results (Foundry rolls its own dice for
    // the table UX; the engine judges them — the dh2-roll-vm pattern), by
    // position or by label. seed: makes the dice that are not forced repeatable.
    "/api/test": (body) => resolveTest(body, rngFor(body), registryFor(body)),
    // Phase 6: a Focus Power test through the power.* pipeline (psy strength,
    // doubles → Phenomena → Perils, opposed resist, attack-mode hits, riders).
    "/api/power": (body) => {
      const rng = rngFor(body);
      const out = resolveFocusPower(body, rng, registryFor(body));
      out.rollTrace = rng.trace;
      return out;
    },
    "/api/damage": (body) => {
      const out = rollDamage(body, rngFor(body), registryFor(body));
      if (out.error) throw new Error(out.error);
      return out;
    },
    "/api/soak": (body) => applySoak(body),
    "/api/parry": (body) => resolveParry(body, rngFor(body), registryFor(body)),
    "/api/attack": (body) => resolveAttack(body, rngFor(body), registryFor(body)),
    "/api/resolve": (body) => {
      const rng = rngFor(body);
      const input = withEncounter(body);
      const out = resolveEngagement(input, rng, registryFor(body));
      annotateRecharge(out, body);
      if (body.encounter || body.attackerKey || body.defenderKey) {
        out.encounter = harvestEngagement(
          body.encounter,
          body.attackerKey ?? "attacker",
          body.defenderKey ?? "defender",
          out,
          { attackerName: input.attacker?.weapon?.name ? input.attacker?.name : void 0, defenderName: input.defender?.name }
        );
      }
      out.rollTrace = rng.trace;
      return out;
    },
    "/api/engage": (body) => {
      const { phase, options = {}, state = {} } = body;
      const { attacker, defender, options: opts } = withEngagementSystem(withEncounter({ ...body, options }));
      const reg = registryFor(body);
      const rng = rngFor(body);
      let out;
      switch (phase) {
        case "attack":
          out = engageAttackRoll(attacker, reg, rng, defender);
          annotateRecharge({ attack: out }, body);
          break;
        case "damage":
          out = engageDamage(attacker, state.attack ?? {}, reg, rng, defender);
          break;
        case "evasion":
          out = engageEvasion(defender, state.attack?.test?.dos ?? 0, reg, rng, state.attack?.preventsParry, attacker.weapon ?? null);
          break;
        case "onhit": {
          out = engageOnHit(attacker, defender, state.attack?.hits ?? [], state.evaded ?? 0, opts, reg, rng);
          if (body.encounter || body.attackerKey || body.defenderKey) {
            out.encounter = harvestEngagement(
              body.encounter,
              body.attackerKey ?? "attacker",
              body.defenderKey ?? "defender",
              { attack: { effects: state.attack?.effects ?? [], hits: out.hits } }
            );
          }
          break;
        }
        default:
          throw new DslError(`Unknown engagement phase '${phase}'`, 0, 0);
      }
      out.rollTrace = rng.trace;
      return out;
    },
    // Ship encounters (version 2 documents, ship-encounter.mjs): make one, apply effects through the kernel, edit it.
    "/api/encounter/new": (body, { work } = {}) => {
      checkDsl(body);
      for (const [key, ship] of Object.entries(body.ships ?? {})) checkShipSize(ship?.build, `ships.${key}.build`);
      const [dslKey, entry] = shipRules(body);
      return newShipEncounter(body, { dslKey, entry }, { work });
    },
    "/api/encounter/apply": (body, { work } = {}) => applyToShip(body, encounterRules(body), rngFor(body), { work }),
    "/api/encounter/set": (body, { work } = {}) => setShipEncounter(body, encounterRules(body), { work }),
    // A ship encounter ticks a whole round. For any other document,
    // Phase 4: run one upkeep phase over the encounter document.
    // { encounter, phase: 'TURN_START'|'TURN_END'|'ROUND_END', actorKey?, customRules?, disabledRules? }
    "/api/encounter/tick": (body, { work } = {}) => {
      const { encounter } = body;
      if (encounter !== void 0 && (encounter === null || typeof encounter !== "object" || Array.isArray(encounter))) throw new Error(`encounter must be an object (received ${encounter === null ? "null" : typeNameOf(encounter)})`);
      if (isShipEncounter(encounter)) return tickShipEncounter(body, encounterRules(body), rngFor(body), { work });
      const reg = registryFor(body);
      const rng = rngFor(body);
      const out = tickEncounter(body.encounter ?? emptyEncounter(), body.phase, reg, rng, body.actorKey ?? null);
      out.rollTrace = rng.trace;
      return out;
    },
    // A scenario: a script of encounter steps with forced dice and expectations (scenario.mjs). Rule text comes in the body only.
    "/api/scenario/run": (body) => scenarioRoute(body),
    // Configuration sanity: RAW prerequisite violations in the active talent/
    // trait toggles (the Roll page's Warnings/errors log). Prerequisites not in
    // the DSL (or characteristics not supplied) are skipped — see dependencies.mjs.
    // { talents?, traits?, characteristics? } → { warnings: [...] }
    "/api/config/check": (body) => ({
      warnings: checkDependencies(body ?? {}, { talents: availableTalents, traits: availableTraits })
    })
  };
  var typeNameOf = (v) => Array.isArray(v) ? "array" : typeof v;
  function dslText(value, field) {
    if (value == null) return value;
    if (typeof value !== "string") {
      throw new Error(`\`${field}\` must be a string of DSL text (received ${typeNameOf(value)})`);
    }
    return value;
  }
  function ruleIds(value, field) {
    if (value == null) return value;
    if (!Array.isArray(value)) {
      throw new Error(`\`${field}\` must be an array of rule ids (received ${typeNameOf(value)})`);
    }
    return value;
  }
  function seedOf({ seed }) {
    if (seed === void 0 || seed === null || seed === "") return null;
    const n = typeof seed === "number" ? seed : typeof seed === "string" && seed.trim() ? Number(seed) : NaN;
    if (!Number.isFinite(n)) throw new Error(`seed must be a finite number (received ${JSON.stringify(seed)})`);
    return n;
  }
  function rngFor(body) {
    const seed = seedOf(body);
    return rollScript(body.forcedRolls ?? [], seed === null ? Math.random : seededRng(seed));
  }
  function registryFor(body) {
    return buildRegistry(dslText(body.customRules, "customRules"), ruleIds(body.disabledRules, "disabledRules"));
  }
  function withEncounter(body) {
    const enc = body.encounter;
    if (!enc && !body.attackerKey && !body.defenderKey) return body;
    const input = { ...body };
    const atkKey = body.attackerKey ?? "attacker", defKey = body.defenderKey ?? "defender";
    if (enc) {
      if (input.attacker) input.attacker = mergeActorState(input.attacker, enc, atkKey);
      if (input.defender) {
        input.defender = mergeActorState(input.defender, enc, defKey);
        const dmg = enc.actors?.[defKey]?.armourDamage;
        if (dmg && Object.keys(dmg).length) input.options = { ...input.options ?? {}, armourDamage: dmg };
      }
      for (const [key, side] of [[atkKey, input.attacker], [defKey, input.defender]]) {
        if (!side?.characteristics) continue;
        const a = encounterActor(enc, key, side.name);
        a.stats.characteristics = { ...a.stats.characteristics, ...side.characteristics };
        if (side.unnatural) a.stats.unnatural = { ...a.stats.unnatural, ...side.unnatural };
        if (side.talents?.length) a.stats.talents = side.talents;
        if (side.traits?.length) a.stats.traits = side.traits;
      }
    }
    return input;
  }
  function annotateRecharge(result, body) {
    var _a;
    const key = body.attackerKey ?? "attacker";
    if (body.encounter?.actors?.[key]?.cooldowns?.recharge && result.attack) {
      ((_a = result.attack).effects ?? (_a.effects = [])).push({
        name: "Recharging",
        effect: "the weapon is still recharging from the previous shot (Recharge) \u2014 it cannot fire until after the wielder's next turn ends"
      });
    }
  }
  function validateCharacterRoute(body) {
    const doc = migrateCharacter(body?.character ?? body ?? {});
    const result = validateCharacter(doc);
    const out = { ok: result.ok, errors: result.errors, warnings: result.warnings, character: doc };
    if (result.ok) out.combatant = characterToCombatant(doc);
    return { status: 200, body: out };
  }
  function validateRules(body) {
    try {
      const text = dslText(body?.rules, "rules") ?? "";
      const { programs: [program], registers } = compileRegisters([text]);
      const effects = compile(program, { registers });
      compileTables(program);
      compileActions(program, { fallback: body?.system });
      checkPlayNames(program, registers, { tables: program.tables.length ? [...program.tables, ...buildRegistry().tables()].map((t) => t.name) : [] });
      return {
        status: 200,
        body: {
          ok: true,
          count: effects.length,
          effects: effects.map((e) => ({ id: e.id, name: e.name, source: e.source, checkpoint: e.checkpoint, priority: e.priority, replaces: e.replaces ?? null }))
        }
      };
    } catch (err) {
      const out = { ok: false, error: err.message };
      if (err instanceof DslError) {
        out.message = err.rawMessage;
        out.line = err.line;
        out.col = err.col;
      }
      return { status: 400, body: out };
    }
  }
  var POST_OWN_STATUS = {
    "/api/rules/validate": validateRules,
    "/api/character/validate": validateCharacterRoute
  };
  var GET_ROUTES = Object.keys(GET);
  var POST_ROUTES = [...Object.keys(POST_OWN_STATUS), ...Object.keys(POST)];
  var LARGE_BODY_ROUTES = Object.freeze([
    "/api/ship",
    "/api/ship/action",
    "/api/encounter/new",
    "/api/encounter/apply",
    "/api/encounter/set",
    "/api/encounter/tick",
    "/api/scenario/run"
  ]);
  function dispatch(method, path, body = {}, context = {}) {
    const verb = String(method || "GET").toUpperCase();
    if (verb === "GET") {
      const fn = GET[path];
      if (!fn) return { status: 404, body: { error: `Unknown endpoint ${path}` } };
      try {
        const out = fn();
        if (out && typeof out.then === "function") {
          return out.then(
            (body2) => ({ status: 200, body: body2 }),
            (err) => ({ status: 400, body: { error: err.message } })
          );
        }
        return { status: 200, body: out };
      } catch (err) {
        return { status: 400, body: { error: err.message } };
      }
    }
    if (verb === "POST") {
      if (Object.hasOwn(POST_OWN_STATUS, path)) return POST_OWN_STATUS[path](body ?? {});
      const fn = POST[path];
      if (!fn) return { status: 404, body: { error: `Unknown endpoint ${path}` } };
      try {
        return { status: 200, body: fn(body ?? {}, context) };
      } catch (err) {
        return { status: 400, body: { error: err.message } };
      }
    }
    return { status: 405, body: { error: `Method ${verb} not allowed` } };
  }

  // api/lib/pages-api.mjs
  (function installLocalApi() {
    if (typeof window === "undefined" || !window.fetch) return;
    const realFetch = window.fetch.bind(window);
    window.fetch = async (input, init = {}) => {
      const url = typeof input === "string" ? input : input && input.url || "";
      const apiPath = apiPathname(url);
      if (!apiPath) return realFetch(input, init);
      const method = (init.method || typeof input === "object" && input.method || "GET").toUpperCase();
      let body = {};
      const raw = init.body ?? (typeof input === "object" ? input.body : void 0);
      if (raw) {
        try {
          body = JSON.parse(raw);
        } catch {
          body = {};
        }
      }
      const { status, body: out } = await dispatch(method, apiPath, body);
      return new Response(JSON.stringify(out), {
        status,
        headers: { "Content-Type": "application/json" }
      });
    };
    window.__DH2_LOCAL_API__ = true;
    function apiPathname(u) {
      try {
        const parsed = new URL(u, window.location.href);
        return parsed.pathname.startsWith("/api/") ? parsed.pathname : null;
      } catch {
        const m = String(u).match(/\/api\/[^?#]*/);
        return m ? m[0] : null;
      }
    }
  })();
})();
