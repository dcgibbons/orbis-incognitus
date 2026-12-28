import './styles.css';

import { AudioSynth } from './engine/audio/synth.ts';
import { EventBus } from './engine/core/events.ts';
import { SeededRng } from './engine/core/rng.ts';
import { DioramaRenderer } from './engine/render/dioramaRenderer.ts';
import { CampaignController } from './engine/sim/campaign.ts';
import { SimulationClock } from './engine/sim/clock.ts';
import { ExpeditionController } from './engine/sim/expedition.ts';
import { ClueJournal } from './engine/sim/journal.ts';
import {
  applySaveSnapshot,
  createSaveSnapshot,
  getPubSaveTimestamp,
  hasPubQuest,
  loadPubQuest,
  parseSaveJson,
  savePubQuest,
  serializeSaveJson,
} from './engine/sim/saveManager.ts';
import { computeCarryCapacity, computeCarryLoad } from './engine/sim/transfer.ts';
import {
  EuropeWaterfrontController,
  VillageSceneController,
} from './engine/sim/villageScene.ts';
import type {
  ActiveSceneMode,
  ClockSpeed,
  DifficultyLevel,
  EngineEvent,
  PaceMode,
  WaterfrontBuildingId,
} from './engine/types.ts';
import { EncounterModal } from './engine/ui/encounterModal.ts';
import { EuropeModal, type EuropeTab } from './engine/ui/europeModal.ts';
import { HudController } from './engine/ui/hud.ts';
import { InputController } from './engine/ui/input.ts';
import { ReturnModal } from './engine/ui/returnModal.ts';
import { TitleScreen } from './engine/ui/titleScreen.ts';
import { TransferModal } from './engine/ui/transferModal.ts';
import { VillageBar } from './engine/ui/villageBar.ts';
import { WaterfrontBar } from './engine/ui/waterfrontBar.ts';
import { WorldMap } from './engine/world/worldMap.ts';
import { COLUMBUS_DEF } from './episodes/columbus/definition.ts';
import { loadColumbusWorld } from './episodes/columbus/worldLoader.ts';

async function bootstrap(): Promise<void> {
  const app = document.getElementById('app');
  if (!app) {
    throw new Error('Missing #app mount element');
  }

  const canvasHost = document.createElement('div');
  canvasHost.id = 'canvas-host';
  app.appendChild(canvasHost);

  const hudHost = document.createElement('div');
  hudHost.id = 'hud-host';
  app.appendChild(hudHost);

  const events = new EventBus<EngineEvent>();
  const journal = new ClueJournal();
  const campaign = new CampaignController('journeyman');
  const clock = new SimulationClock(
    COLUMBUS_DEF.startYear,
    COLUMBUS_DEF.endYear,
    4, // Start in May 1492 (lush northern spring/summer!)
    (clockState) => {
      events.emit({ type: 'clockTick', clock: clockState });
    },
  );
  const audio = new AudioSynth();

  let fogEnabled = true;
  let lastIsWorldMap = false;
  let currentMonth = clock.getState().month;
  let currentWorldMode: 'historical' | 'procedural' = 'historical';
  let currentSeed = 'NEW-WORLD-1492';
  let worldSwitching = false;

  const renderer = new DioramaRenderer(canvasHost, {
    fogEnabled,
    month: currentMonth,
  });

  // Load curated Western Sea (1492) procedural chart
  const initialWorldData = await loadColumbusWorld({ mode: 'historical' });
  let world = new WorldMap(initialWorldData);
  const expedition = new ExpeditionController(world, COLUMBUS_DEF, events, journal, clock);
  campaign.startNewCampaignInEurope(
    expedition.state,
    expedition.inventory,
    world,
    'journeyman',
  );
  expedition.restoreExpeditionState({ ...expedition.state });
  if (!clock.getState().paused) {
    clock.togglePause();
  }

  journal.addEntry({
    dateLabel: clock.getDateLabel(),
    category: 'diary',
    title: 'Royal Commission — Seville, 1492',
    detail:
      'Docked on the Spanish waterfront with 4 ships, 100 men, 52 weeks of food, 300 trade goods, and 220g in your treasury. Visit the Outfitters, Palace, Home, or Pub, or board your flagship to set sail.',
  });

  renderer.setWorld(world, COLUMBUS_DEF);
  renderer.setParty(expedition.state);
  world.consumeDirtyChunks(); // Initial full build already includes revealed starting radius

  events.emit({
    type: 'worldLoaded',
    sourceLabel: world.data.sourceLabel,
    width: world.width,
    height: world.height,
    seed: world.data.seed,
  });

  if (hasPubQuest()) {
    journal.addEntry({
      dateLabel: clock.getDateLabel(),
      category: 'diary',
      title: 'Saved Quest Awaits',
      detail: 'A saved expedition rests at the Pub. Press P (Hub / Pub) to restore it.',
    });
  }

  let hud: HudController;
  let transferModal: TransferModal;
  let returnModal: ReturnModal;
  let encounterModal: EncounterModal;
  let europeModal: EuropeModal;
  let titleScreen: TitleScreen;
  let villageBar: VillageBar;
  let waterfrontBar: WaterfrontBar;
  let input: InputController;
  let wasPausedBeforeModal = false;
  let wasPausedBeforeVillage = false;

  let sceneMode: ActiveSceneMode = 'europe';
  let activeVillage: VillageSceneController | null = null;
  let interiorElapsed = 0;
  let lastEuropeBuilding: WaterfrontBuildingId | null = 'palace';
  let lastVillageHudPush = 0;
  let villageRngSeq = 1;
  const waterfront = new EuropeWaterfrontController();
  waterfront.resetAtBuilding('palace');
  renderer.setSceneMode('europe');
  renderer.updateWaterfrontScene(waterfront.state, 0);

  const isAnyModalOpen = (): boolean =>
    titleScreen.isOpen() ||
    transferModal.isOpen() ||
    returnModal.isOpen() ||
    encounterModal.isOpen() ||
    europeModal.isOpen();

  const setSceneMode = (next: ActiveSceneMode): void => {
    sceneMode = next;
    renderer.setSceneMode(next);
    if (input) {
      input.setSpaceActionMode(next === 'village' ? 'strike' : 'pause');
    }
    if (next !== 'village') {
      villageBar?.close();
    }
    if (next !== 'europe') {
      waterfrontBar?.close();
    }
  };

  const restorePauseAfterModal = (): void => {
    if (sceneMode !== 'overworld') return;
    if (!wasPausedBeforeModal && !isAnyModalOpen()) {
      const st = clock.getState();
      if (st.paused) {
        clock.togglePause();
      }
    }
  };

  const pauseForModal = (): void => {
    if (!isAnyModalOpen() && sceneMode === 'overworld') {
      wasPausedBeforeModal = clock.getState().paused;
    }
    if (!clock.getState().paused) {
      clock.togglePause();
    }
  };

  const syncVillageVisibility = (): void => {
    const diff = campaign.getState().difficulty;
    renderer.setVillageVisibility(
      diff === 'novice' || !fogEnabled,
      expedition.getSpottedVillageIds(diff),
    );
  };

  const syncHud = (): void => {
    const zoom = renderer.getZoomState();
    const cs = campaign.getState();
    const snap = expedition.buildHudSnapshot(fogEnabled, zoom.isWorldMap, audio.isMuted(), {
      rankTitle: cs.rankTitle,
      treasuryGold: cs.treasuryGold,
      difficulty: cs.difficulty,
      hasPubSave: hasPubQuest(),
      inEurope: cs.inEurope,
    });
    hud.update({
      ...snap,
      sceneMode,
    });
  };

  const openWaterfrontScene = (atBuilding: WaterfrontBuildingId | null = lastEuropeBuilding): void => {
    if (returnModal.isOpen()) return;
    if (transferModal.isOpen()) transferModal.close();
    if (encounterModal.isOpen()) encounterModal.close();
    if (europeModal.isOpen()) europeModal.close();
    if (activeVillage) {
      activeVillage = null;
      expedition.closeEncounter();
    }
    pauseForModal();
    waterfront.resetAtBuilding(atBuilding);
    setSceneMode('europe');
    waterfrontBar.open(waterfront.state);
    renderer.updateWaterfrontScene(waterfront.state, interiorElapsed);
    syncHud();
  };

  const openEuropeModal = (tab?: EuropeTab): void => {
    if (returnModal.isOpen()) return;
    if (encounterModal.isOpen()) closeEncounterModal();
    if (activeVillage) {
      closeVillageScene(false);
    }
    if (transferModal.isOpen()) {
      transferModal.close();
    }
    if (europeModal.isOpen()) {
      europeModal.close();
      if (campaign.getState().inEurope) {
        openWaterfrontScene(lastEuropeBuilding);
      } else {
        restorePauseAfterModal();
        syncHud();
      }
      return;
    }
    pauseForModal();
    let targetTab: EuropeTab;
    if (tab) {
      targetTab = tab;
    } else if (campaign.getState().inEurope) {
      const nearby = waterfront.state.nearbyBuilding;
      if (!nearby) {
        hud.showToast(
          'SEVILLE QUAY',
          'Walk to a building doorway (Palace, Outfitters, Home, Pub, or Ship) to enter.',
          'discovery',
        );
        return;
      }
      targetTab = nearby;
    } else {
      targetTab = 'home';
    }
    lastEuropeBuilding = targetTab;
    if (sceneMode === 'europe') {
      waterfrontBar.close();
    }
    europeModal.open(targetTab);
    syncHud();
  };

  const closeEuropeModal = (): void => {
    if (!europeModal.isOpen()) return;
    europeModal.close();
    if (campaign.getState().inEurope) {
      openWaterfrontScene(lastEuropeBuilding);
      return;
    }
    restorePauseAfterModal();
    syncHud();
  };

  const applyImportedSnapshot = async (
    snapshot: NonNullable<ReturnType<typeof loadPubQuest>>,
  ): Promise<{ ok: boolean; error?: string }> => {
    if (
      snapshot.worldMeta.mode !== currentWorldMode ||
      (snapshot.worldMeta.mode === 'procedural' && snapshot.worldMeta.seed !== currentSeed)
    ) {
      const nextData = await loadColumbusWorld({
        mode: snapshot.worldMeta.mode,
        seed: snapshot.worldMeta.seed ?? 'NEW-WORLD-1492',
      });
      currentWorldMode = snapshot.worldMeta.mode;
      currentSeed = snapshot.worldMeta.seed ?? currentSeed;
      world = new WorldMap(nextData);
      expedition.setWorld(world);
      renderer.setWorld(world, COLUMBUS_DEF);
    }

    const res = applySaveSnapshot(snapshot, {
      world,
      clock,
      expedition,
      campaign,
      journal,
    });
    if (!res.ok) return res;

    currentMonth = clock.getState().month;
    renderer.setMonth(currentMonth);
    renderer.updateDirtyChunks(world.consumeDirtyChunks());
    renderer.refreshStructures();
    renderer.setParty(expedition.state);
    audio.playSaveChime();
    if (campaign.getState().inEurope) {
      openWaterfrontScene('pub');
    } else {
      setSceneMode('overworld');
      syncVillageVisibility();
      syncHud();
    }
    return { ok: true };
  };

  const openTransferModal = (): void => {
    if (returnModal.isOpen() || encounterModal.isOpen() || europeModal.isOpen()) return;
    if (transferModal.isOpen()) {
      transferModal.close();
      restorePauseAfterModal();
      syncHud();
      return;
    }
    const ctx = expedition.getTransferContext();
    if (!ctx) {
      audio.playHazard();
      hud.showToast('CANNOT TRANSFER', 'Supplies cannot be stowed in open water.', 'hazard');
      return;
    }
    pauseForModal();
    transferModal.open(ctx);
    syncHud();
  };

  const openEncounterModal = (settlementId?: number): void => {
    if (returnModal.isOpen() || transferModal.isOpen() || europeModal.isOpen()) return;
    if (encounterModal.isOpen() || activeVillage) return;
    const session = expedition.openEncounter(settlementId);
    if (!session) {
      audio.playHazard();
      hud.showToast('NO VILLAGE NEARBY', 'Approach a native village to make contact.', 'hazard');
      return;
    }
    const st = session.getState();
    wasPausedBeforeVillage = clock.getState().paused;
    if (!clock.getState().paused) {
      clock.togglePause();
    }
    expedition.setDemoMode(false);
    audio.playVillageEnter(st.cultureCode);

    const rng = new SeededRng(`village-${st.settlementId}-${villageRngSeq++}`);
    activeVillage = new VillageSceneController(session, COLUMBUS_DEF, rng, {
      getPlayerMen: () => expedition.inventory.raw.men,
      onBump: (alarm, message, triggeredCombat) => {
        events.emit({
          type: 'villageBump',
          settlementId: st.settlementId,
          alarm,
          message,
        });
        if (triggeredCombat) {
          audio.playCombat(false);
          hud.showToast('VILLAGE ALARM!', 'Warriors draw their weapons! Press Space to strike.', 'hazard');
        }
        if (activeVillage) {
          villageBar.update(session.getState(), activeVillage.state, expedition.inventory.getState());
        }
        syncHud();
      },
      onCombatHit: (target, damage, warriorsRemaining, menRemaining) => {
        events.emit({
          type: 'villageCombatHit',
          settlementId: st.settlementId,
          target,
          damage,
          warriorsRemaining,
          menRemaining,
        });
        audio.playCombat(target === 'warrior');
        if (activeVillage) {
          villageBar.update(session.getState(), activeVillage.state, expedition.inventory.getState());
        }
        syncHud();
      },
      onOutcome: (res) => {
        if (res.incaEmpireClaimed) {
          audio.playDiscovery('new_world');
        }
        hud.showToast(res.headline, res.detail, res.kind === 'combat' ? 'hazard' : 'discovery');
        renderer.refreshStructures();
        if (!expedition.state.alive) {
          closeVillageScene(false);
        } else if (activeVillage) {
          villageBar.update(res.state, activeVillage.state, expedition.inventory.getState());
        }
        syncHud();
      },
    });

    setSceneMode('village');
    villageBar.open(st, activeVillage.state, expedition.inventory.getState());
    renderer.updateVillageScene(activeVillage.state, interiorElapsed);
    syncHud();
  };

  const closeVillageScene = (retreat = false): void => {
    if (!activeVillage) return;
    const ctrl = activeVillage;
    activeVillage = null;
    if (!ctrl.state.exited) {
      ctrl.leave(retreat);
    }
    villageBar.close();
    expedition.closeEncounter();
    setSceneMode('overworld');
    if (expedition.state.alive && !wasPausedBeforeVillage && !isAnyModalOpen()) {
      if (clock.getState().paused) {
        clock.togglePause();
      }
    }
    renderer.refreshStructures();
    renderer.setParty(expedition.state);
    syncVillageVisibility();
    syncHud();
  };

  const closeEncounterModal = (): void => {
    if (activeVillage) {
      closeVillageScene(false);
      return;
    }
    if (!encounterModal.isOpen()) return;
    encounterModal.close();
    expedition.closeEncounter();
    restorePauseAfterModal();
    syncHud();
  };

  const askBearers = (): void => {
    const clue = expedition.askBearersForRumor();
    if (clue) {
      audio.playDiscovery('village');
      hud.showToast(clue.title.toUpperCase(), clue.detail, 'discovery');
    }
    syncHud();
  };

  const tryBoardShip = (): void => {
    if (returnModal.isOpen() || encounterModal.isOpen() || europeModal.isOpen()) return;
    const res = expedition.boardNearbyShip();
    if (!res.ok) {
      audio.playHazard();
      hud.showToast('CANNOT BOARD', res.error ?? 'No ship anchored nearby.', 'hazard');
      return;
    }
    if (transferModal.isOpen()) {
      transferModal.close();
      restorePauseAfterModal();
    }
    renderer.refreshStructures();
    renderer.setParty(expedition.state);
    syncHud();
  };

  const switchWorld = async (mode: 'historical' | 'procedural', seed: string): Promise<void> => {
    if (worldSwitching) return;
    worldSwitching = true;
    try {
      transferModal.close();
      returnModal.close();
      europeModal.close();
      if (encounterModal.isOpen()) {
        encounterModal.close();
        expedition.closeEncounter();
      }
      const nextSeed = seed.trim() || 'NEW-WORLD-1492';
      currentWorldMode = mode;
      currentSeed = nextSeed;
      const nextData = await loadColumbusWorld({
        mode,
        seed: nextSeed,
      });
      world = new WorldMap(nextData);
      journal.clear();
      expedition.setWorld(world);
      campaign.startNewCampaignInEurope(
        expedition.state,
        expedition.inventory,
        world,
        campaign.getState().difficulty,
      );
      expedition.restoreExpeditionState({ ...expedition.state });
      if (!clock.getState().paused) {
        clock.togglePause();
      }
      clock.setMonth(currentMonth);
      journal.addEntry({
        dateLabel: clock.getDateLabel(),
        category: 'diary',
        title: mode === 'historical' ? 'Western Sea Chart Loaded' : 'Uncharted World Forged',
        detail: `Commissioned at Seville for ${nextData.sourceLabel} (${nextData.width}×${nextData.height}).`,
      });
      renderer.setWorld(world, COLUMBUS_DEF);
      renderer.setMonth(currentMonth);
      renderer.setFogEnabled(fogEnabled);
      renderer.setParty(expedition.state);
      lastEuropeBuilding = 'palace';
      waterfront.resetAtBuilding('palace');
      setSceneMode('europe');
      renderer.updateWaterfrontScene(waterfront.state, interiorElapsed);
      syncVillageVisibility();
      world.consumeDirtyChunks();
      audio.playDiscovery('new_world');
      hud.showToast(
        mode === 'historical' ? 'SEVILLE WATERFRONT (1492)' : `NEW WORLD: ${seed || '1492'}`,
        nextData.sourceLabel,
        'discovery',
      );
      europeModal.open('palace');
      syncHud();
    } finally {
      worldSwitching = false;
    }
  };

  const toggleMap = (): void => {
    audio.unlock();
    renderer.applyCameraInput(undefined, undefined, true);
    const zoom = renderer.getZoomState();
    audio.playMapToggle(zoom.isWorldMap);
    lastIsWorldMap = zoom.isWorldMap;
    events.emit({
      type: 'mapZoom',
      zoomNormalized: zoom.zoomNormalized,
      isWorldMap: zoom.isWorldMap,
    });
    syncHud();
  };

  const toggleFog = (): void => {
    audio.unlock();
    fogEnabled = !fogEnabled;
    renderer.setFogEnabled(fogEnabled);
    audio.playMapToggle(!fogEnabled);
    syncHud();
  };

  hud = new HudController(hudHost, {
    onSpeedChange: (speed: ClockSpeed) => {
      audio.unlock();
      clock.setSpeed(speed);
      syncHud();
    },
    onPaceChange: (pace: PaceMode) => {
      audio.unlock();
      expedition.setPace(pace);
      syncHud();
    },
    onToggleMap: toggleMap,
    onToggleFog: toggleFog,
    onMonthChange: (month: number) => {
      currentMonth = ((Math.floor(month) % 12) + 12) % 12;
      clock.setMonth(currentMonth);
      renderer.setMonth(currentMonth);
      syncHud();
    },
    onToggleAudio: () => {
      audio.unlock();
      audio.setMuted(!audio.isMuted());
      syncHud();
    },
    onSwitchWorld: (mode, seed) => {
      audio.unlock();
      void switchWorld(mode, seed);
    },
    onResetCamera: () => {
      audio.unlock();
      renderer.setParty(expedition.state);
      const zoom = renderer.getZoomState();
      if (zoom.isWorldMap) {
        toggleMap();
      }
      syncHud();
    },
    onOpenTransfer: () => {
      audio.unlock();
      openTransferModal();
    },
    onBoardShip: () => {
      audio.unlock();
      tryBoardShip();
    },
    onEnterVillage: () => {
      audio.unlock();
      openEncounterModal();
    },
    onAskBearers: () => {
      audio.unlock();
      askBearers();
    },
    onOpenEurope: () => {
      audio.unlock();
      openEuropeModal();
    },
    onWalkWaterfront: () => {
      audio.unlock();
      openWaterfrontScene(lastEuropeBuilding);
    },
    onStopDemo: () => {
      audio.unlock();
      expedition.setDemoMode(false);
      hud.showToast('MANUAL CONTROL', 'Observer demo ended — helm is yours.', 'discovery');
      syncHud();
    },
  });

  const departEuropeToSea = (): { ok: boolean; error?: string } => {
    audio.unlock();
    if (!campaign.getState().inEurope) {
      closeEuropeModal();
      return { ok: true };
    }
    const res = campaign.departEurope(expedition.state, expedition.inventory, world, COLUMBUS_DEF);
    if (!res.ok) {
      audio.playHazard();
      hud.showToast('CANNOT SET SAIL', res.error ?? 'Check ships, crew, and provisions.', 'hazard');
      return res;
    }
    renderer.refreshStructures();
    renderer.setParty(expedition.state);
    setSceneMode('overworld');
    syncVillageVisibility();
    audio.playSailOut();
    events.emit({ type: 'campaignUpdated', campaign: campaign.getState() });
    journal.addEntry({
      dateLabel: clock.getDateLabel(),
      category: 'diary',
      title: `Voyage ${campaign.getState().voyageCount} Departs Seville`,
      detail: 'Setting sail west from 30°N toward the unknown New World.',
      x: Math.floor(expedition.state.x),
      y: Math.floor(expedition.state.y),
    });
    europeModal.close();
    waterfrontBar.close();
    wasPausedBeforeModal = false;
    if (clock.getState().paused) clock.togglePause();
    hud.showToast(
      'SETTING SAIL',
      `Voyage ${campaign.getState().voyageCount} departs for the New World!`,
      'discovery',
    );
    syncHud();
    return { ok: true };
  };

  waterfrontBar = new WaterfrontBar(hudHost, {
    onWalkToBuilding: (id) => {
      audio.unlock();
      waterfront.moveToBuilding(id);
    },
    onEnterBuilding: (id) => {
      audio.unlock();
      lastEuropeBuilding = id;
      openEuropeModal(id);
    },
    onSetSail: () => {
      departEuropeToSea();
    },
  });

  const syncVillageBar = (session = expedition.getActiveEncounter()): void => {
    if (!activeVillage || !session) return;
    activeVillage.syncFromEncounter();
    villageBar.update(session.getState(), activeVillage.state, expedition.inventory.getState());
  };

  villageBar = new VillageBar(hudHost, {
    onOfferGifts: () => {
      audio.unlock();
      const s = expedition.getActiveEncounter();
      if (!s || !activeVillage) return;
      const res = s.offerGifts();
      if (res.ok) {
        audio.playTrade();
        activeVillage.triggerGiftVisual();
      } else {
        audio.playHazard();
      }
      hud.showToast(res.headline, res.detail, res.ok ? 'discovery' : 'hazard');
      syncVillageBar(s);
      syncHud();
    },
    onAmaze: () => {
      audio.unlock();
      const s = expedition.getActiveEncounter();
      if (!s || !activeVillage) return;
      const res = s.amazeNatives();
      if (res.ok) {
        audio.playDiscovery('village');
        activeVillage.triggerAmazeVisual();
      } else {
        audio.playHazard();
      }
      hud.showToast(res.headline, res.detail, res.ok ? 'discovery' : 'hazard');
      syncVillageBar(s);
      syncHud();
    },
    onTrade: (req) => {
      audio.unlock();
      const s = expedition.getActiveEncounter();
      if (!s || !activeVillage) return;
      if (!activeVillage.state.nearChief && s.getState().phase !== 'trading') {
        const opened = s.openTrade();
        if (!opened.ok) {
          audio.playHazard();
          hud.showToast(opened.headline, opened.detail, 'hazard');
          syncVillageBar(s);
          return;
        }
      }
      const res = s.executeBarter(req);
      if (res.ok) audio.playTrade();
      else audio.playHazard();
      hud.showToast(res.headline, res.detail, res.ok ? 'discovery' : 'hazard');
      syncVillageBar(s);
      syncHud();
    },
    onAttack: () => {
      audio.unlock();
      if (!activeVillage) return;
      activeVillage.startCombat();
      audio.playCombat(false);
      hud.showToast('BATTLE JOINED', 'Press Space or Strike to fight! Walk to edge to retreat.', 'hazard');
      syncVillageBar();
      syncHud();
    },
    onStrike: () => {
      audio.unlock();
      if (!activeVillage) return;
      const hit = activeVillage.playerStrike();
      if (!hit.hit) {
        hud.showToast('OUT OF RANGE', 'Move closer to a warrior to strike.', 'hazard');
      }
      syncVillageBar();
      syncHud();
    },
    onBuildMission: () => {
      audio.unlock();
      const s = expedition.getActiveEncounter();
      if (!s || !activeVillage) return;
      const res = s.buildOutpost('MISSION');
      if (res.ok) {
        audio.playOutpostBuilt('MISSION');
        renderer.refreshStructures();
      } else {
        audio.playHazard();
      }
      hud.showToast(res.headline, res.detail, res.ok ? 'discovery' : 'hazard');
      syncVillageBar(s);
      syncHud();
    },
    onBuildFort: () => {
      audio.unlock();
      const s = expedition.getActiveEncounter();
      if (!s || !activeVillage) return;
      const res = s.buildOutpost('FORT');
      if (res.ok) {
        audio.playOutpostBuilt('FORT');
        renderer.refreshStructures();
      } else {
        audio.playHazard();
      }
      hud.showToast(res.headline, res.detail, res.ok ? 'discovery' : 'hazard');
      syncVillageBar(s);
      syncHud();
    },
    onLeave: (retreat) => {
      audio.unlock();
      closeVillageScene(retreat);
    },
  });

  europeModal = new EuropeModal(hudHost, {
    getState: () => {
      const inv = expedition.inventory.getState();
      const cs = campaign.getState();
      return {
        campaign: cs,
        ratings: campaign.computeCategoryRatings(world, expedition.state),
        inventory: inv,
        clock: clock.getState(),
        discoveredCounts: world.getDiscoveredCounts(),
        hasPubSave: hasPubQuest(),
        pubSavedAt: getPubSaveTimestamp(),
        inEurope: cs.inEurope,
        missionsBuilt: expedition.state.missionsBuilt,
        fortsBuilt: expedition.state.fortsBuilt,
        incaEmpireClaimed: expedition.state.incaEmpireClaimed,
        carryUsed: computeCarryLoad(inv),
        carryCap: computeCarryCapacity(inv.men, inv.bearers, inv.ships, true),
        demoMode: expedition.isDemoMode(),
      };
    },
    onRequestAudience: () => {
      audio.unlock();
      const verdict = campaign.evaluateCourtAudience(expedition.state, world, clock);
      audio.playCourtFanfare(verdict.promoted, verdict.jailedMonths > 0);
      events.emit({ type: 'campaignUpdated', campaign: campaign.getState() });
      journal.addEntry({
        dateLabel: clock.getDateLabel(),
        category: 'diary',
        title: `Royal Audience: ${verdict.rankTitle}`,
        detail: `${verdict.headline} (${verdict.performanceAdjective}) ${verdict.treatmentMessage}`,
      });
      syncHud();
      return verdict;
    },
    onOutfitterTrade: (item, dir, bundles = 1) => {
      audio.unlock();
      const draftInv = expedition.inventory.getState();
      const res = campaign.executeOutfitterTrade(item, dir, draftInv, bundles);
      if (res.ok) {
        expedition.restoreExpeditionState({ ...expedition.state, inventory: draftInv });
        audio.playTrade();
        events.emit({ type: 'campaignUpdated', campaign: campaign.getState() });
        syncHud();
      } else {
        audio.playHazard();
      }
      return res;
    },
    onSetDifficulty: (diff: DifficultyLevel) => {
      campaign.setDifficulty(diff);
      events.emit({ type: 'campaignUpdated', campaign: campaign.getState() });
      syncHud();
    },
    onSavePub: () => {
      audio.unlock();
      const snap = createSaveSnapshot({
        world,
        worldMode: currentWorldMode,
        seed: currentSeed,
        clock,
        expedition,
        campaign,
        journal,
      });
      const saved = savePubQuest(snap);
      if (saved) {
        audio.playSaveChime();
        hud.showToast('QUEST SAVED', 'Your maps and ledgers are safely recorded at the Pub.', 'discovery');
        syncHud();
        return { ok: true, savedAtIso: snap.savedAtIso };
      }
      audio.playHazard();
      return { ok: false, error: 'Browser storage unavailable — use Export Save (.json).' };
    },
    onRestorePub: () => {
      audio.unlock();
      const snap = loadPubQuest();
      if (!snap) {
        audio.playHazard();
        return { ok: false, error: 'No saved quest found in the Pub.' };
      }
      void applyImportedSnapshot(snap).then((res) => {
        if (res.ok) {
          hud.showToast('QUEST RESTORED', `Resumed from ${snap.savedAtIso.slice(0, 10)}.`, 'discovery');
          europeModal.refresh();
        } else {
          hud.showToast('RESTORE FAILED', res.error ?? 'Could not restore save.', 'hazard');
        }
      });
      return { ok: true };
    },
    onExportSave: () => {
      audio.unlock();
      const snap = createSaveSnapshot({
        world,
        worldMode: currentWorldMode,
        seed: currentSeed,
        clock,
        expedition,
        campaign,
        journal,
      });
      audio.playSaveChime();
      return serializeSaveJson(snap);
    },
    onImportSave: (jsonText: string) => {
      audio.unlock();
      const parsed = parseSaveJson(jsonText);
      if (!parsed.ok) {
        audio.playHazard();
        return { ok: false, error: parsed.error };
      }
      void applyImportedSnapshot(parsed.snapshot).then((res) => {
        if (res.ok) {
          hud.showToast('SAVE IMPORTED', 'Expedition loaded successfully.', 'discovery');
          europeModal.refresh();
        } else {
          hud.showToast('IMPORT FAILED', res.error ?? 'Could not apply save.', 'hazard');
        }
      });
      return { ok: true };
    },
    onSetSail: departEuropeToSea,
    onDiscoverAll: () => {
      audio.unlock();
      const count = expedition.discoverEverything();
      fogEnabled = false;
      renderer.setFogEnabled(false);
      renderer.updateDirtyChunks(world.consumeDirtyChunks());
      syncVillageVisibility();
      audio.playDiscovery('new_world');
      hud.showToast(
        'ALL LANDS REVEALED',
        `Royal cartographers unlocked ${count} sites across the map.`,
        'discovery',
      );
      syncHud();
      europeModal.refresh();
    },
    onToggleDemo: (next: boolean) => {
      audio.unlock();
      expedition.setDemoMode(next);
      if (next) {
        if (campaign.getState().inEurope) {
          departEuropeToSea();
        } else {
          europeModal.close();
          setSceneMode('overworld');
          wasPausedBeforeModal = false;
          if (clock.getState().paused) clock.togglePause();
        }
        hud.showToast('OBSERVER (DEMO)', 'Automated voyage engaged. Move with WASD or click Stop Demo.', 'discovery');
      } else {
        hud.showToast('MANUAL CONTROL', 'Observer demo stopped.', 'discovery');
      }
      syncHud();
      if (europeModal.isOpen()) europeModal.refresh();
    },
    onWalkWaterfront: () => {
      audio.unlock();
      openWaterfrontScene(lastEuropeBuilding);
    },
    onClose: () => {
      closeEuropeModal();
    },
  });

  const makeFallbackError = (msg: string) => ({
    ok: false as const,
    headline: 'NO ENCOUNTER',
    detail: msg,
    kind: 'error' as const,
    state: {
      settlementId: 0,
      settlementName: '',
      cultureCode: 0,
      cultureName: '',
      cultureColorHex: 0,
      approachPace: expedition.state.pace,
      mood: 0,
      alarm: 0,
      aggression: 0,
      warriors: 0,
      foodStock: 0,
      goldStock: 0,
      giftsGiven: 0,
      amazed: false,
      converted: false,
      subjugated: false,
      eliminated: false,
      freeTribute: false,
      phase: 'resolved' as const,
      hasMission: false,
      hasFort: false,
      allowConquest: COLUMBUS_DEF.actionPolicy.allowConquest,
      log: [],
    },
  });

  encounterModal = new EncounterModal(hudHost, {
    onOfferGifts: () => {
      audio.unlock();
      const s = expedition.getActiveEncounter();
      if (!s) return makeFallbackError('No active village encounter.');
      const res = s.offerGifts();
      if (res.ok) audio.playTrade();
      else audio.playHazard();
      encounterModal.showResult(res);
      syncHud();
      return res;
    },
    onAmaze: () => {
      audio.unlock();
      const s = expedition.getActiveEncounter();
      if (!s) return makeFallbackError('No active village encounter.');
      const res = s.amazeNatives();
      if (res.ok) audio.playDiscovery('village');
      else audio.playHazard();
      encounterModal.showResult(res);
      syncHud();
      return res;
    },
    onOpenTrade: () => {
      audio.unlock();
      const s = expedition.getActiveEncounter();
      if (!s) return makeFallbackError('No active village encounter.');
      const res = s.openTrade();
      if (res.ok) audio.playTrade();
      else audio.playHazard();
      encounterModal.showResult(res);
      syncHud();
      return res;
    },
    onBarter: (req) => {
      audio.unlock();
      const s = expedition.getActiveEncounter();
      if (!s) return makeFallbackError('No active village encounter.');
      const res = s.executeBarter(req);
      if (res.ok) audio.playTrade();
      else audio.playHazard();
      encounterModal.showResult(res);
      syncHud();
      return res;
    },
    onCombat: () => {
      audio.unlock();
      const s = expedition.getActiveEncounter();
      if (!s) return makeFallbackError('No active village encounter.');
      const res = s.engageCombat();
      const won = res.ok && expedition.state.alive;
      audio.playCombat(won);
      if ((res.casualties ?? 0) > 0 || !won) {
        renderer.triggerHazardPulse();
      }
      if (res.incaEmpireClaimed) {
        audio.playDiscovery('new_world');
      }
      encounterModal.showResult(res);
      if (!expedition.state.alive) {
        encounterModal.close();
        expedition.closeEncounter();
      }
      syncHud();
      return res;
    },
    onBuildOutpost: (kind) => {
      audio.unlock();
      const s = expedition.getActiveEncounter();
      if (!s) return makeFallbackError('No active village encounter.');
      const res = s.buildOutpost(kind);
      if (res.ok) {
        audio.playOutpostBuilt(kind);
        renderer.refreshStructures();
      } else {
        audio.playHazard();
      }
      encounterModal.showResult(res);
      syncHud();
      return res;
    },
    onLeave: () => {
      closeEncounterModal();
    },
    getExpeditionStats: () => {
      const inv = expedition.inventory.getState();
      const isShip = expedition.state.mode === 'ship';
      return {
        men: inv.men,
        bearers: inv.bearers,
        foodWeeks: inv.foodWeeks,
        goods: inv.goods,
        gold: inv.gold,
        carryUsed: computeCarryLoad(inv),
        carryCap: computeCarryCapacity(inv.men, inv.bearers, inv.ships, isShip),
      };
    },
  });

  transferModal = new TransferModal(hudHost, {
    onConfirm: (nextExp, nextTarget) => {
      const result = expedition.applyTransfer(nextExp, nextTarget);
      if (result.ok) {
        renderer.refreshStructures();
        transferModal.close();
        restorePauseAfterModal();
        syncHud();
      } else {
        audio.playHazard();
      }
      return result;
    },
    onBoardShip: () => {
      audio.unlock();
      tryBoardShip();
    },
    onClose: () => {
      restorePauseAfterModal();
      syncHud();
    },
  });

  returnModal = new ReturnModal(hudHost, {
    onSetSailAgain: () => {
      audio.unlock();
      const saved = loadPubQuest();
      if (expedition.state.alive === false && saved) {
        void applyImportedSnapshot(saved).then((res) => {
          if (res.ok) {
            clock.advanceMonths(12);
            hud.showToast('RESTORED FROM PUB', 'A year has passed since your last Pub record.', 'hazard');
            wasPausedBeforeModal = false;
            if (clock.getState().paused) clock.togglePause();
            syncHud();
          }
        });
        return;
      }
      if (!expedition.state.alive) {
        campaign.applyLostExpeditionPenalty(clock);
        expedition.startNewVoyage();
        campaign.arriveInEurope(expedition.state, world);
        expedition.restoreExpeditionState({ ...expedition.state });
        renderer.refreshStructures();
        renderer.setParty(expedition.state);
        pauseForModal();
        europeModal.open('outfit');
        syncHud();
        return;
      }
      expedition.startNewVoyage();
      renderer.refreshStructures();
      renderer.setParty(expedition.state);
      audio.playSailOut();
      wasPausedBeforeModal = false;
      if (clock.getState().paused) {
        clock.togglePause();
      }
      hud.showToast('NEW VOYAGE', 'Setting sail once more from 30°N.', 'discovery');
      syncHud();
    },
    onClose: () => {
      syncHud();
    },
  });

  // Wire domain events -> audio, VFX, modals & toast notifications
  events.on('discovery', (ev) => {
    audio.playDiscovery(ev.payload.kind);
    const pts = ev.payload.points > 0 ? ` (+${ev.payload.points} pts)` : '';
    hud.showToast(ev.payload.title, `${ev.payload.detail}${pts}`, 'discovery');
    syncHud();
  });

  events.on('hazard', (ev) => {
    audio.playHazard();
    renderer.triggerHazardPulse();
    hud.showToast('EXPEDITION HAZARD', ev.message, 'hazard');
    syncHud();
  });

  events.on('alert', (ev) => {
    audio.playHazard();
    hud.showToast('EXPEDITION NOTICE', ev.message, 'hazard');
    syncHud();
  });

  events.on('structuresChanged', () => {
    renderer.refreshStructures();
    syncHud();
  });

  events.on('bearerRunaway', (ev) => {
    audio.playHazard();
    hud.showToast('BEARERS FLED!', ev.message, 'hazard');
    if (ev.overloaded && sceneMode === 'overworld' && !isAnyModalOpen()) {
      openTransferModal();
    }
    syncHud();
  });

  events.on('fortRevolt', (ev) => {
    audio.playHazard();
    renderer.triggerHazardPulse();
    renderer.refreshStructures();
    hud.showToast('FORT REVOLT!', ev.message, 'hazard');
    syncHud();
  });

  events.on('villageBump', (ev) => {
    audio.playHazard();
    hud.showToast('VILLAGE ALARM', ev.message, 'hazard');
    syncHud();
  });

  events.on('settlementEntered', (ev) => {
    if (!isAnyModalOpen() && sceneMode === 'overworld') {
      openEncounterModal(ev.settlementId);
    }
  });

  events.on('encounterOutcome', (ev) => {
    if (ev.kind === 'empire') {
      audio.playDiscovery('new_world');
    }
    hud.showToast(ev.headline, ev.detail, ev.kind === 'combat' ? 'hazard' : 'discovery');
    syncHud();
  });

  events.on('europeReturn', () => {
    campaign.arriveInEurope(expedition.state, world);
    expedition.restoreExpeditionState({
      ...expedition.state,
      inventory: { ...expedition.inventory.getState(), gold: 0 },
    });
    renderer.refreshStructures();
    const verdict = campaign.evaluateCourtAudience(expedition.state, world, clock);
    audio.playCourtFanfare(verdict.promoted, verdict.jailedMonths > 0);
    pauseForModal();
    wasPausedBeforeModal = true;
    lastEuropeBuilding = 'palace';
    setSceneMode('europe');
    waterfront.resetAtBuilding('palace');
    waterfrontBar.close();
    europeModal.open('palace');
    syncHud();
  });

  events.on('expeditionLost', (ev) => {
    audio.playHazard();
    renderer.triggerHazardPulse();
    pauseForModal();
    wasPausedBeforeModal = true;
    returnModal.open(ev.summary);
    syncHud();
  });

  events.on('moveStep', (ev) => {
    audio.playMoveStep(ev.mode);
  });

  events.on('modeChange', (ev) => {
    const msg = ev.mode === 'ship' ? 'All aboard! Setting sail.' : 'Landfall — expedition ashore.';
    hud.showToast(ev.mode === 'ship' ? 'EMBARKED' : 'ASHORE', msg, 'discovery');
    syncHud();
  });

  events.on('clockTick', (ev) => {
    if (ev.clock.month !== currentMonth) {
      currentMonth = ev.clock.month;
      renderer.setMonth(currentMonth);
    }
    syncHud();
  });

  input = new InputController(canvasHost, {
    onFirstGesture: () => {
      audio.unlock();
    },
    onPace: (pace) => {
      expedition.setPace(pace);
      syncHud();
    },
    onTogglePause: () => {
      clock.togglePause();
      syncHud();
    },
    shouldInterceptSpace: () => sceneMode === 'village' && activeVillage !== null && !isAnyModalOpen(),
    onStrike: () => {
      if (sceneMode !== 'village' || !activeVillage || isAnyModalOpen()) return;
      audio.unlock();
      const hit = activeVillage.playerStrike();
      if (!hit.hit) {
        hud.showToast('OUT OF RANGE', 'Move closer to a warrior to strike.', 'hazard');
      }
      syncVillageBar();
      syncHud();
    },
    onSpeed: (speed) => {
      clock.setSpeed(speed);
      syncHud();
    },
    onToggleMap: toggleMap,
    onToggleFog: toggleFog,
    onToggleDiary: () => {
      hud.toggleDiary();
    },
    onTransfer: () => {
      audio.unlock();
      openTransferModal();
    },
    onBoardShip: () => {
      audio.unlock();
      tryBoardShip();
    },
    onEnterVillage: () => {
      audio.unlock();
      openEncounterModal();
    },
    onAskBearers: () => {
      audio.unlock();
      askBearers();
    },
    onOpenEurope: () => {
      audio.unlock();
      openEuropeModal();
    },
    onEscape: () => {
      if (titleScreen.isOpen()) {
        return;
      }
      if (europeModal.isOpen()) {
        closeEuropeModal();
      } else if (activeVillage) {
        closeVillageScene(activeVillage.state.inCombat);
      } else if (encounterModal.isOpen()) {
        closeEncounterModal();
      } else if (transferModal.isOpen()) {
        transferModal.close();
        restorePauseAfterModal();
        syncHud();
      } else if (returnModal.isOpen()) {
        returnModal.close();
        syncHud();
      }
    },
    onClickCanvas: (clientX, clientY) => {
      if (isAnyModalOpen()) return;
      if (sceneMode === 'village' && activeVillage) {
        const pt = renderer.pickInteriorPoint(clientX, clientY);
        if (pt) activeVillage.setTarget(pt.x, pt.z);
        return;
      }
      if (sceneMode === 'europe') {
        const pt = renderer.pickInteriorPoint(clientX, clientY);
        if (pt) waterfront.setTarget(pt.x, pt.z);
        return;
      }
      if (expedition.isDemoMode()) {
        expedition.setDemoMode(false);
      }
      const tile = renderer.pickWorldTile(clientX, clientY);
      if (tile) {
        expedition.setWaypoint(tile.x, tile.y);
      }
    },
  });

  titleScreen = new TitleScreen(hudHost, {
    hasPubSave: () => hasPubQuest(),
    getPubSavedAt: () => getPubSaveTimestamp(),
    onStart: async (opts) => {
      audio.unlock();
      const targetSeed = opts.seed.trim() || 'NEW-WORLD-1492';
      if (
        opts.worldMode !== currentWorldMode ||
        (opts.worldMode === 'procedural' && targetSeed !== currentSeed)
      ) {
        currentWorldMode = opts.worldMode;
        currentSeed = targetSeed;
        const nextData = await loadColumbusWorld({
          mode: opts.worldMode,
          seed: targetSeed,
        });
        world = new WorldMap(nextData);
        expedition.setWorld(world);
        renderer.setWorld(world, COLUMBUS_DEF);
        renderer.setMonth(currentMonth);
        renderer.setFogEnabled(fogEnabled);
        world.consumeDirtyChunks();
      }
      journal.clear();
      campaign.startNewCampaignInEurope(
        expedition.state,
        expedition.inventory,
        world,
        opts.difficulty,
      );
      expedition.restoreExpeditionState({ ...expedition.state });
      if (!clock.getState().paused) {
        clock.togglePause();
      }
      journal.addEntry({
        dateLabel: clock.getDateLabel(),
        category: 'diary',
        title: 'Royal Commission — Seville, 1492',
        detail:
          'Docked on the Spanish waterfront with 4 ships, 100 men, 52 weeks of food, 300 trade goods, and 220g in your treasury. Visit the Outfitters, Palace, Home, or Pub, or board your flagship to set sail.',
      });
      lastEuropeBuilding = 'palace';
      waterfront.resetAtBuilding('palace');
      setSceneMode('europe');
      renderer.updateWaterfrontScene(waterfront.state, interiorElapsed);
      syncVillageVisibility();

      titleScreen.close();
      hud.setVisible(true);

      if (opts.demoMode) {
        expedition.setDemoMode(true);
        departEuropeToSea();
        hud.showToast(
          'OBSERVER (DEMO)',
          'Automated voyage engaged. Move with WASD or click Stop Demo.',
          'discovery',
        );
      } else {
        audio.playSaveChime();
        europeModal.open('palace');
        hud.showToast(
          'SEVILLE WATERFRONT (1492)',
          'Accept your Royal Commission, walk the quay, visit Outfitters, or board your ship to set sail.',
          'discovery',
        );
      }
      syncHud();
    },
    onContinuePub: async () => {
      audio.unlock();
      const snap = loadPubQuest();
      if (!snap) {
        audio.playHazard();
        return { ok: false, error: 'No saved quest found in the Pub.' };
      }
      const res = await applyImportedSnapshot(snap);
      if (!res.ok) {
        audio.playHazard();
        return res;
      }
      titleScreen.close();
      hud.setVisible(true);
      if (!campaign.getState().inEurope && clock.getState().paused) {
        clock.togglePause();
      }
      hud.showToast('QUEST RESTORED', `Resumed from ${snap.savedAtIso.slice(0, 10)}.`, 'discovery');
      syncHud();
      return { ok: true };
    },
    onImportSave: async (jsonText: string) => {
      audio.unlock();
      const parsed = parseSaveJson(jsonText);
      if (!parsed.ok) {
        audio.playHazard();
        return { ok: false, error: parsed.error };
      }
      const res = await applyImportedSnapshot(parsed.snapshot);
      if (!res.ok) {
        audio.playHazard();
        return res;
      }
      titleScreen.close();
      hud.setVisible(true);
      if (!campaign.getState().inEurope && clock.getState().paused) {
        clock.togglePause();
      }
      hud.showToast('SAVE IMPORTED', 'Expedition loaded successfully.', 'discovery');
      syncHud();
      return { ok: true };
    },
  });

  const onResize = (): void => {
    renderer.resize();
  };
  window.addEventListener('resize', onResize);

  // Initial HUD hidden behind Title & Main Menu Screen over live 3D Seville Waterfront
  hud.setVisible(false);
  syncHud();
  titleScreen.open();

  let rafId = 0;
  let lastTimeMs = performance.now();
  let hudAccum = 0;

  const frame = (nowMs: number): void => {
    const dt = Math.min(0.1, Math.max(0.001, (nowMs - lastTimeMs) / 1000));
    lastTimeMs = nowMs;

    const cmd = input.poll();
    const modalOpen = isAnyModalOpen();

    if (sceneMode === 'overworld') {
      if (cmd.panDelta.x !== 0 || cmd.panDelta.y !== 0 || cmd.zoomDelta !== 0) {
        renderer.applyCameraInput(cmd.panDelta, cmd.zoomDelta, false);
      }

      if (!modalOpen) {
        clock.advance(dt);
        if (expedition.isDemoMode() && (cmd.dx !== 0 || cmd.dy !== 0)) {
          expedition.setDemoMode(false);
          hud.showToast('MANUAL CONTROL', 'Observer demo ended — helm is yours.', 'discovery');
        }
        if (expedition.isDemoMode()) {
          expedition.stepDemoAutopilot(dt);
        } else {
          expedition.update(dt, cmd.dx, cmd.dy);
        }
      } else {
        expedition.update(0, 0, 0);
      }

      const dirtyChunks = world.consumeDirtyChunks();
      if (dirtyChunks.length > 0) {
        renderer.updateDirtyChunks(dirtyChunks);
      }

      syncVillageVisibility();
      renderer.setParty(expedition.state);
      renderer.render(dt);

      const zoom = renderer.getZoomState();
      if (zoom.isWorldMap !== lastIsWorldMap) {
        lastIsWorldMap = zoom.isWorldMap;
        events.emit({
          type: 'mapZoom',
          zoomNormalized: zoom.zoomNormalized,
          isWorldMap: zoom.isWorldMap,
        });
        syncHud();
      }
    } else if (sceneMode === 'village' && activeVillage) {
      interiorElapsed += dt;
      if (!modalOpen) {
        activeVillage.step(dt, cmd.dx, cmd.dy);
      }
      renderer.updateVillageScene(activeVillage.state, interiorElapsed);
      renderer.render(dt);
      if (activeVillage.state.exited) {
        closeVillageScene(activeVillage.state.retreated);
      } else {
        lastVillageHudPush += dt;
        if (lastVillageHudPush >= 0.1) {
          lastVillageHudPush = 0;
          syncVillageBar();
        }
      }
    } else if (sceneMode === 'europe') {
      interiorElapsed += dt;
      if (!modalOpen) {
        waterfront.step(dt, cmd.dx, cmd.dy);
        const entered = waterfront.state.enteredBuilding;
        if (entered) {
          lastEuropeBuilding = entered;
          openEuropeModal(entered);
        }
      }
      renderer.updateWaterfrontScene(waterfront.state, interiorElapsed);
      waterfrontBar.update(waterfront.state);
      renderer.render(dt);
    }

    hudAccum += dt;
    if (hudAccum >= 0.12) {
      hudAccum = 0;
      syncHud();
    }

    rafId = requestAnimationFrame(frame);
  };

  rafId = requestAnimationFrame(frame);

  window.addEventListener('beforeunload', () => {
    cancelAnimationFrame(rafId);
    window.removeEventListener('resize', onResize);
    input.dispose();
    titleScreen.dispose();
    waterfrontBar.dispose();
    villageBar.dispose();
    europeModal.dispose();
    encounterModal.dispose();
    transferModal.dispose();
    returnModal.dispose();
    hud.dispose();
    audio.dispose();
    renderer.dispose();
  });
}

void bootstrap();
