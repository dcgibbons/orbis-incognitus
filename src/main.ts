import './styles.css';

import { AudioSynth } from './engine/audio/synth.ts';
import { EventBus } from './engine/core/events.ts';
import { SeededRng } from './engine/core/rng.ts';
import { DioramaRenderer } from './engine/render/dioramaRenderer.ts';
import {
  acceptItemOffer,
  buyVillageLocalGood,
  evaluatePortSale,
  getVillageLocalGoods,
  proposeItemOffer,
} from './engine/sim/barterItems.ts';
import {
  auctionSpecimensAtPort,
  buildBeforeIceRumorGraph,
  buyOrToggleShipRig,
  charterForwardBase,
  createInitialBeforeIceStatus,
  disburseAnnualGrant,
  getCelestialSeasonLabel,
  getPortCostMultiplier,
  hasEquippedRig,
  hireOrDismissSpecialist,
  normalizeBeforeIceStatus,
  recalcBeforeIceStatus,
  repairHullAtPort,
  submitEvidenceAtCongress,
} from './engine/sim/beforeIce.ts';
import { buildOrFindCacheHut, retrieveItemFromCacheHut, stashItemInCacheHut } from './engine/sim/cacheHut.ts';
import { CampaignController } from './engine/sim/campaign.ts';
import { SimulationClock } from './engine/sim/clock.ts';
import { ExpeditionController } from './engine/sim/expedition.ts';
import { executeFastTravel, getFastTravelRoutes } from './engine/sim/fastTravel.ts';
import { ClueJournal } from './engine/sim/journal.ts';
import {
  createFieldPullSession,
  extractFieldPull,
  fireSonarPulse,
  fireSpyglassScan,
  getSonarCooldownSec,
  pushFieldPullLayer,
  stepSonarPulses,
  type FieldPullSession,
  type FieldPullTarget,
  type SonarBearingHint,
  type SonarEcho,
  type SonarPulseState,
} from './engine/sim/fieldOps.ts';
import {
  getCharterDef,
  isCharterId,
  loadMetaArchive,
  recordMilestone,
  recordRunOutcome,
  setSelectedCharter,
  type CharterPerkId,
  type MetaArchiveState,
} from './engine/sim/metaArchive.ts';
import { createInitialExplorerHealth } from './engine/sim/livingstoneHealth.ts';
import { buildRumorGraph, countDiscoveredRumors, querySettlementRumor } from './engine/sim/rumorGraph.ts';
import { TipsController, type TipId } from './engine/sim/tips.ts';
import {
  PUB_SAVE_KEY,
  applySaveSnapshot,
  createSaveSnapshot,
  decodeUint8Rle,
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
import {
  CultureId,
  FogLevel,
  TerrainId,
  type ActiveSceneMode,
  type BeforeIceStatus,
  type ClockSpeed,
  type DifficultyLevel,
  type EngineEvent,
  type GameDefinition,
  type LivingstoneExpeditionStatus,
  type PaceMode,
  type PendingItemNegotiation,
  type RumorNode,
  type Structure,
  type WaterfrontBuildingId,
} from './engine/types.ts';
import { EncounterModal } from './engine/ui/encounterModal.ts';
import { EuropeModal, type EuropeTab } from './engine/ui/europeModal.ts';
import { ExpeditionEndModal } from './engine/ui/expeditionEndModal.ts';
import { FieldPullBar } from './engine/ui/fieldPullBar.ts';
import { HudController } from './engine/ui/hud.ts';
import { InputController } from './engine/ui/input.ts';
import { MapTooltip, type MapTooltipKind } from './engine/ui/mapTooltip.ts';
import { PackModal } from './engine/ui/packModal.ts';
import { PortModal } from './engine/ui/portModal.ts';
import { ReturnModal } from './engine/ui/returnModal.ts';
import { TipsBanner } from './engine/ui/tipsBanner.ts';
import { TitleScreen } from './engine/ui/titleScreen.ts';
import { TransferModal } from './engine/ui/transferModal.ts';
import { VillageBar } from './engine/ui/villageBar.ts';
import { WaterfrontBar } from './engine/ui/waterfrontBar.ts';
import { WorldCalloutOverlay } from './engine/ui/worldCallouts.ts';
import { WorldMap } from './engine/world/worldMap.ts';
import {
  BEFORE_ICE_SHOP_CATALOG,
  BEFORE_THE_ICE_DEF,
} from './episodes/before-the-ice/definition.ts';
import { loadBeforeIceWorld } from './episodes/before-the-ice/worldLoader.ts';
import { COLUMBUS_DEF } from './episodes/columbus/definition.ts';
import { loadColumbusWorld } from './episodes/columbus/worldLoader.ts';
import type { EpisodeId } from './episodes/index.ts';
import {
  LIVINGSTONE_DEF,
  LIVINGSTONE_SHOP_CATALOG,
  ROYAL_TOMB_RELIC,
  VILLAGE_LOCAL_GOODS_CATALOG,
} from './episodes/livingstone/definition.ts';
import { loadLivingstoneWorld } from './episodes/livingstone/worldLoader.ts';

const LIVINGSTONE_SAVE_KEY = 'orbis.livingstone.save.v1';
const BEFORE_ICE_SAVE_KEY = 'orbis.beforeIce.save.v1';

function isModernEpisode(epId: EpisodeId): boolean {
  return epId === 'livingstone' || epId === 'before-the-ice';
}

function saveKeyForEpisode(epId: EpisodeId): string {
  if (epId === 'before-the-ice') return BEFORE_ICE_SAVE_KEY;
  if (epId === 'livingstone') return LIVINGSTONE_SAVE_KEY;
  return PUB_SAVE_KEY;
}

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
  audio.attachGlobalUnlock();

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
  let activeEpisodeId: EpisodeId = 'columbus';
  let activeDef: GameDefinition = COLUMBUS_DEF;
  let rumorGraph: RumorNode[] = [];
  let livingstoneStatus: LivingstoneExpeditionStatus | null = null;
  let beforeIceStatus: BeforeIceStatus | null = null;
  const sonarPulses: SonarPulseState[] = [];
  const sonarEchoes: SonarEcho[] = [];
  let sonarBearingHint: SonarBearingHint | null = null;
  let sonarCooldown = 0;
  let nextSonarPulseId = 1;
  let fieldPullSession: FieldPullSession | null = null;
  let fieldPullTarget: FieldPullTarget | null = null;
  const fieldOpsRng = new SeededRng('orbis-field-ops-1920');
  let metaArchive: MetaArchiveState = loadMetaArchive();
  let activeCharterId: CharterPerkId = metaArchive.selectedCharter;
  let runOutcomeRecorded = false;
  let runCheatUsed = false;
  let runDemoUsed = false;
  const canRecordMeta = (): boolean =>
    !expedition.isDemoMode() && !runDemoUsed && !runCheatUsed;
  const buildMetaSaveFields = () => ({
    charterId: activeCharterId,
    metaFlags: {
      outcomeRecorded: runOutcomeRecorded,
      cheatUsed: runCheatUsed,
      demoUsed: runDemoUsed,
    },
  });
  const exitObserverDemo = (): void => {
    if (!expedition.isDemoMode()) return;
    expedition.setDemoMode(false);
    observerVillagePhase = null;
    observerVillageTimer = 0;
    observerEuropeTimer = 0;
    hud.showToast('MANUAL CONTROL', 'Observer demo ended — helm is yours.', 'discovery');
  };
  const maybeRecordColumbusAudience = (verdict: ReturnType<CampaignController['evaluateCourtAudience']>): void => {
    if (!(verdict.isEndgame1540 || verdict.isViceroyVictory)) return;
    if (runOutcomeRecorded || !canRecordMeta()) return;
    runOutcomeRecorded = true;
    const rRes = recordRunOutcome(metaArchive, {
      episodeId: 'columbus',
      victory: verdict.isViceroyVictory || verdict.ratings.overallPct >= 50,
      score: verdict.ratings.totalPoints,
      empireClaimed: Boolean(expedition.state.incaEmpireClaimed),
    });
    metaArchive = rRes.state;
    if (rRes.newCurios.length > 0) {
      hud.showToast(
        'ATLAS CURIO UNLOCKED',
        rRes.newCurios.map((c) => `${c.icon} ${c.name}`).join(' · '),
        'discovery',
      );
    }
  };
  const worldCallouts = new WorldCalloutOverlay(hudHost);
  const mapTooltip = new MapTooltip(hudHost);
  const tips = new TipsController();
  const tipsBanner = new TipsBanner(hudHost, {
    onDismiss: () => {
      tips.dismiss();
    },
    onDisableTips: () => {
      tips.setEnabled(false);
      syncHud();
    },
  });
  const maybeShowTip = (id: TipId): void => {
    if (expedition.isDemoMode() || titleScreen.isOpen() || expeditionEndModal.isOpen()) return;
    const tip = tips.trigger(id, activeEpisodeId);
    if (tip) {
      tipsBanner.show(tip);
    }
  };
  let lastExpeditionMode: 'ship' | 'land' | 'canoe' = 'ship';
  let fieldPullBar!: FieldPullBar;
  const clearFieldOpsState = (): void => {
    sonarPulses.length = 0;
    sonarEchoes.length = 0;
    sonarBearingHint = null;
    sonarCooldown = 0;
    fieldPullSession = null;
    fieldPullTarget = null;
    fieldPullBar?.close();
    worldCallouts.clear();
    mapTooltip.hide();
    tipsBanner.hide();
    renderer.syncSonarOverlay(sonarPulses, sonarEchoes, null);
  };
  let cachedHasPubSave = false;
  let cachedSaveEpisode: EpisodeId | null = null;
  const refreshCachedPubSave = (epId: EpisodeId = activeEpisodeId): boolean => {
    cachedSaveEpisode = epId;
    cachedHasPubSave = hasPubQuest(undefined, saveKeyForEpisode(epId));
    return cachedHasPubSave;
  };
  let loadingEpisode = false;

  const initialWorldData = await loadColumbusWorld({ mode: 'historical' });
  let world = new WorldMap(initialWorldData);
  let expedition = new ExpeditionController(world, COLUMBUS_DEF, events, journal, clock);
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
  let packModal: PackModal;
  let portModal: PortModal;
  let expeditionEndModal: ExpeditionEndModal;
  let titleScreen: TitleScreen;
  let villageBar: VillageBar;
  let waterfrontBar: WaterfrontBar;
  let input: InputController;
  let wasPausedBeforeModal = false;
  let wasPausedBeforeVillage = false;

  let sceneMode: ActiveSceneMode = 'europe';
  let activeVillage: VillageSceneController | null = null;
  let pendingNegotiation: PendingItemNegotiation | null = null;
  let interiorElapsed = 0;
  let lastEuropeBuilding: WaterfrontBuildingId | null = 'palace';
  let lastVillageHudPush = 0;
  let villageRngSeq = 1;
  let observerVillagePhase: 'approach' | 'interact' | 'exit' | null = null;
  let observerVillageTimer = 0;
  let observerEuropeTimer = 0;
  let interiorStepDist = 0;
  const waterfront = new EuropeWaterfrontController('seville', 'Seville Quay');
  let colonialPort: EuropeWaterfrontController | null = null;
  const getActiveWaterfront = (): EuropeWaterfrontController =>
    isModernEpisode(activeEpisodeId) && colonialPort ? colonialPort : waterfront;
  waterfront.resetAtBuilding('palace');
  renderer.setSceneMode('europe');

  const enterWaterfrontBuilding = (id: WaterfrontBuildingId): void => {
    audio.unlock();
    if (isAnyModalOpen()) return;
    exitObserverDemo();
    if (isModernEpisode(activeEpisodeId) && colonialPort) {
      if (id === 'ship') {
        audio.playSteamWhistle();
        waterfrontBar.close();
        setSceneMode('overworld');
        restorePauseAfterModal();
        maybeShowTip(
          activeEpisodeId === 'before-the-ice' ? 'ep3_sonar_pulse' : 'ep2_pack_and_bearings',
        );
        syncHud();
        return;
      }
      if (id === 'home') {
        restAtColonialHarborInn();
        return;
      }
      colonialPort.resetAtBuilding(id);
      portModal.open(
        id === 'outfit'
          ? 'trade'
          : id === 'pub'
            ? 'travel'
            : activeEpisodeId === 'before-the-ice' && id === 'palace'
              ? 'dossier'
              : 'save',
      );
      syncHud();
      return;
    }
    lastEuropeBuilding = id;
    openEuropeModal(id);
  };

  renderer.setPortCallbacks({
    onWalkToBuilding: (id) => {
      audio.unlock();
      if (isAnyModalOpen()) return;
      exitObserverDemo();
      getActiveWaterfront().moveToBuilding(id);
    },
    onEnterBuilding: (id) => {
      if (isAnyModalOpen()) return;
      exitObserverDemo();
      enterWaterfrontBuilding(id);
    },
  });
  renderer.updateWaterfrontScene(waterfront.state, 0, false);

  const onPortDoorwayKeyDown = (ev: KeyboardEvent): void => {
    if (sceneMode !== 'europe' || isAnyModalOpen()) return;
    if (ev.key === 'Enter' || ev.key === 'e' || ev.key === 'E') {
      const target = ev.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      const nearby = getActiveWaterfront().state.nearbyBuilding;
      if (nearby) {
        ev.preventDefault();
        enterWaterfrontBuilding(nearby);
      }
    }
  };
  window.addEventListener('keydown', onPortDoorwayKeyDown);

  const isAnyModalOpen = (): boolean =>
    titleScreen.isOpen() ||
    transferModal.isOpen() ||
    returnModal.isOpen() ||
    encounterModal.isOpen() ||
    europeModal.isOpen() ||
    packModal.isOpen() ||
    portModal.isOpen() ||
    expeditionEndModal.isOpen();

  const syncMusicMode = (): void => {
    if (titleScreen?.isOpen()) {
      audio.setMusicMode('title');
    } else if (sceneMode === 'village') {
      audio.setMusicMode('village');
    } else if (sceneMode === 'europe') {
      audio.setMusicMode(isModernEpisode(activeEpisodeId) ? 'port' : 'seville');
    } else {
      audio.setMusicMode(
        activeEpisodeId === 'before-the-ice'
          ? 'ancient'
          : activeEpisodeId === 'livingstone'
            ? 'interior'
            : 'ocean',
      );
    }
  };

  const setSceneMode = (next: ActiveSceneMode): void => {
    sceneMode = next;
    interiorStepDist = 0;
    renderer.setSceneMode(next);
    if (input) {
      input.setSpaceActionMode(next === 'village' ? 'strike' : 'pause');
    }
    if (next !== 'village') {
      villageBar?.close();
    }
    if (next !== 'europe') {
      waterfrontBar?.close();
      renderer.setInteriorInteractive(false);
    } else {
      renderer.setInteriorInteractive(!titleScreen?.isOpen() && !isAnyModalOpen());
    }
    if (next !== 'overworld') {
      mapTooltip?.hide();
    }
    syncMusicMode();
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
    mapTooltip.hide();
    if (fieldPullBar?.isOpen()) {
      handleExtractFieldPull();
    }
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

  const getNearbyLivingstoneHub = (): Structure | null => {
    if (!isModernEpisode(activeEpisodeId)) return null;
    const radius = activeEpisodeId === 'before-the-ice' ? 2.5 : 2.2;
    return (
      world.findNearbyStructure(expedition.state.x, expedition.state.y, radius, 'PORT') ??
      world.findNearbyStructure(expedition.state.x, expedition.state.y, 2.2, 'TICKET_OFFICE')
    );
  };

  const syncBeforeIceStatus = (): void => {
    if (activeEpisodeId !== 'before-the-ice' || !beforeIceStatus) return;
    normalizeBeforeIceStatus(beforeIceStatus);
    recalcBeforeIceStatus(beforeIceStatus, world, expedition.inventory);
    expedition.setAllowPolarWaters(hasEquippedRig(beforeIceStatus, 'reinforced_ice_bow'));
    beforeIceStatus.expired =
      !expedition.state.alive && clock.getState().year > activeDef.endYear;
  };

  const maybePayAnnualGrant = (): void => {
    if (activeEpisodeId !== 'before-the-ice' || !beforeIceStatus) return;
    const payout = disburseAnnualGrant(
      beforeIceStatus,
      expedition.inventory,
      clock.getState().year,
    );
    if (!payout.paid) return;
    expedition.state.inventory = expedition.inventory.getState();
    audio.playTrade();
    if (sceneMode === 'overworld') {
      worldCallouts.spawn(
        expedition.state.x,
        1.9,
        expedition.state.y,
        `+£${payout.amount} GRANT`,
        'gold',
      );
    }
    journal.addEntry({
      dateLabel: clock.getDateLabel(),
      category: 'diary',
      title: 'ANNUAL CONGRESS GRANT',
      detail: payout.message,
    });
    hud.showToast('ANNUAL GRANT RECEIVED', payout.message, 'discovery');
  };

  const closeOverlaysForEndModal = (): void => {
    if (activeVillage) closeVillageScene(false);
    clearFieldOpsState();
    portModal.close();
    packModal.close();
    transferModal.close();
    waterfrontBar.close();
    europeModal.close();
  };

  const openBeforeIceEnd = (
    outcome: 'victory' | 'out_of_time' | 'lost',
    headline: string,
    detail: string,
  ): void => {
    syncBeforeIceStatus();
    if (!beforeIceStatus) return;
    closeOverlaysForEndModal();
    pauseForModal();
    wasPausedBeforeModal = true;
    if (outcome === 'victory') {
      audio.playCourtFanfare(true, false);
    } else {
      audio.playHazard();
    }
    const sites = world.data.fieldSites ?? [];
    if (!runOutcomeRecorded && canRecordMeta()) {
      runOutcomeRecorded = true;
      const runRes = recordRunOutcome(metaArchive, {
        episodeId: 'before-the-ice',
        victory: outcome === 'victory',
        score: beforeIceStatus.score,
      });
      metaArchive = runRes.state;
      if (runRes.newCurios.length > 0) {
        hud.showToast('ATLAS CURIO UNLOCKED', runRes.newCurios.map((c) => `${c.icon} ${c.name}`).join(' · '), 'discovery');
      }
    }
    expeditionEndModal.open({
      outcome,
      headline,
      detail,
      year: clock.getState().year,
      status: {
        relicRecovered: beforeIceStatus.keystoneRecovered,
        relicTurnedIn: beforeIceStatus.congressPresented,
        relicName: beforeIceStatus.rankTitle,
        tombDiscovered: beforeIceStatus.triangulated,
        cluesFound: beforeIceStatus.tabletsDecoded,
        totalClues: beforeIceStatus.totalTablets,
        deadlineYear: beforeIceStatus.deadlineYear,
        expired: beforeIceStatus.expired,
        victory: beforeIceStatus.victory,
        relicsArchived: beforeIceStatus.tabletsDecoded,
        sitesCollected: sites.filter((s) => s.collected).length,
        totalSites: sites.length,
        health: expedition.state.health
          ? { ...expedition.state.health }
          : createInitialExplorerHealth(),
        score: beforeIceStatus.score,
      },
      discoveredCounts: world.getDiscoveredCounts(),
      gold: expedition.inventory.raw.gold,
    });
    syncHud();
  };

  const handleToggleBathymetry = (): void => {
    if (activeEpisodeId !== 'before-the-ice' || !beforeIceStatus) return;
    syncBeforeIceStatus();
    if (!beforeIceStatus.bathymetryUnlocked) {
      audio.playHazard();
      hud.showToast(
        'BATHYMETRY LOCKED',
        'Acquire Echo-Sounder Bathymetry Charts at any major Port Outfitter (90g).',
        'hazard',
      );
      return;
    }
    beforeIceStatus.bathymetryActive = !beforeIceStatus.bathymetryActive;
    renderer.setBathymetryLens(beforeIceStatus.bathymetryActive);
    audio.playSonarPing();
    hud.showToast(
      beforeIceStatus.bathymetryActive ? '−120 M BATHYMETRY ON' : '−120 M BATHYMETRY OFF',
      beforeIceStatus.bathymetryActive
        ? 'Exposing drowned Ice Age shelves (Doggerland, Bimini, Sundaland, Mid-Atlantic Ridge).'
        : 'Restored modern 1920 sea level.',
      'discovery',
    );
    syncHud();
  };

  const handleWaitMonth = (): { ok: boolean; message: string } => {
    if (activeEpisodeId !== 'before-the-ice') {
      return { ok: false, message: 'Season waiting is only active in Episode III.' };
    }
    const inHub = Boolean(getNearbyLivingstoneHub());
    if (!inHub && expedition.inventory.raw.foodWeeks < 2) {
      audio.playHazard();
      return { ok: false, message: 'Need at least 2 weeks of provisions to wait in the field.' };
    }
    if (!inHub) {
      expedition.inventory.spendFood(2);
      expedition.state.inventory = expedition.inventory.getState();
    }
    const cs = clock.getState();
    const nextAbsMonth = cs.month + 1;
    const nextMonth = nextAbsMonth % 12;
    const nextYear = cs.year + Math.floor(nextAbsMonth / 12);
    clock.setState({
      ...cs,
      year: nextYear,
      month: nextMonth,
      totalWeeks: cs.totalWeeks + 4,
    });
    expedition.syncClockCursor();
    currentMonth = nextMonth;
    renderer.setMonth(currentMonth);
    audio.playCompassTick();

    if (nextYear > activeDef.endYear) {
      openBeforeIceEnd(
        'out_of_time',
        'OUT OF TIME — 1939',
        'Global tensions close the sea lanes and shutter the World Congress before your dossier is presented.',
      );
      return { ok: false, message: '1939 deadline passed!' };
    }

    const season = getCelestialSeasonLabel(nextMonth);
    const msg = season
      ? `Advanced to ${clock.getDateLabel()} — ✦ ${season} has begun!`
      : `Advanced to ${clock.getDateLabel()}${inHub ? ' (in port)' : ' (−2 wks food)'}.`;
    hud.showToast(season ?? 'TIME ADVANCED', msg, 'discovery');
    syncHud();
    return { ok: true, message: msg };
  };

  const handleSonarPulse = (): void => {
    if (sceneMode !== 'overworld' || titleScreen.isOpen() || expeditionEndModal.isOpen()) return;
    if (isAnyModalOpen()) return;
    if (sonarCooldown > 0) return;

    const isSea = expedition.state.mode === 'ship';
    const charter = getCharterDef(activeCharterId);

    if (activeEpisodeId === 'before-the-ice' && beforeIceStatus) {
      const { pulse, bearingHint } = fireSonarPulse(
        world,
        expedition.state.x,
        expedition.state.y,
        isSea,
        expedition.inventory,
        nextSonarPulseId++,
        beforeIceStatus,
        charter.scanRangeMultiplier,
      );
      sonarPulses.push(pulse);
      sonarCooldown = getSonarCooldownSec(beforeIceStatus);
      if (bearingHint) {
        sonarBearingHint = bearingHint;
      }
      audio.playSonarPing();
      const label = isSea
        ? `SONAR ${Math.round(pulse.maxRadius)}t`
        : `SURVEY ${Math.round(pulse.maxRadius)}t`;
      worldCallouts.spawn(expedition.state.x, 1.4, expedition.state.y, label, 'echo');
      if (pulse.pendingEchoes.length === 0 && bearingHint) {
        hud.showToast(
          'FAINT RESONANCE',
          `Follow the golden chevron toward ${bearingHint.label}.`,
          'discovery',
        );
      }
      return;
    }

    // Episodes I & II: Spyglass / Scouting sweep
    const { pulse, bearingHint } = fireSpyglassScan(
      world,
      expedition.state.x,
      expedition.state.y,
      isSea,
      nextSonarPulseId++,
      charter.scanRangeMultiplier,
    );
    sonarPulses.push(pulse);
    sonarCooldown = 1.6;
    if (bearingHint) {
      sonarBearingHint = bearingHint;
    }
    audio.playCompassTick();
    worldCallouts.spawn(
      expedition.state.x,
      1.4,
      expedition.state.y,
      `SPYGLASS ${Math.round(pulse.maxRadius)}t`,
      'echo',
    );
    if (pulse.pendingEchoes.length > 0) {
      hud.showToast(
        'HORIZON SPOTTED',
        `${pulse.pendingEchoes.length} uncharted sign${pulse.pendingEchoes.length === 1 ? '' : 's'} sighted ahead.`,
        'discovery',
      );
    } else if (bearingHint) {
      hud.showToast(
        'DISTANT BEARING',
        `Follow the golden chevron toward ${bearingHint.label}.`,
        'discovery',
      );
    } else {
      hud.showToast('CLEAR HORIZON', 'No uncharted settlements or mines within spyglass range.', 'discovery');
    }
  };

  const getFieldPullCoords = (target: FieldPullTarget): { x: number; y: number } =>
    target.kind === 'quarry'
      ? { x: target.mine.x, y: target.mine.y }
      : { x: target.site.x, y: target.site.y };

  const handleExtractFieldPull = (): void => {
    if (!fieldPullSession || !fieldPullTarget || !beforeIceStatus) {
      fieldPullSession = null;
      fieldPullTarget = null;
      fieldPullBar.close();
      return;
    }
    if (fieldPullSession.active && !fieldPullSession.collapsed && fieldPullSession.currentLayer > 0) {
      const res = extractFieldPull(
        fieldPullSession,
        fieldPullTarget,
        expedition.inventory,
        beforeIceStatus,
        world,
      );
      expedition.state.inventory = expedition.inventory.getState();
      audio.playFieldBankSuccess();
      if (res.goldGained > 0) {
        worldCallouts.spawn(expedition.state.x, 1.5, expedition.state.y, `+£${res.goldGained}`, 'gold');
      }
      if (res.credibilityGained > 0) {
        worldCallouts.spawn(expedition.state.x, 2.0, expedition.state.y, `+${res.credibilityGained} Cred`, 'cred');
      }
      renderer.refreshStructures();
      const tc = getFieldPullCoords(fieldPullTarget);
      journal.addEntry({
        dateLabel: clock.getDateLabel(),
        category: 'discovery',
        title: fieldPullSession.siteName.toUpperCase(),
        detail: res.summary,
        x: tc.x,
        y: tc.y,
      });
      hud.showToast('SURVEY BANKED', res.summary, 'discovery');
    }
    fieldPullSession = null;
    fieldPullTarget = null;
    fieldPullBar.close();
    syncHud();
  };

  const handlePushFieldPull = (): void => {
    if (!fieldPullSession || !fieldPullTarget || !beforeIceStatus) return;
    const res = pushFieldPullLayer(
      fieldPullSession,
      fieldOpsRng,
      fieldPullTarget,
      expedition.inventory,
      clock.getState(),
      beforeIceStatus,
      world,
    );
    expedition.state.inventory = expedition.inventory.getState();

    if (res.collapsed) {
      audio.playHazard();
      renderer.triggerHazardPulse();
      if (expedition.state.health && res.hpPenalty) {
        expedition.state.health.hp = Math.max(0, expedition.state.health.hp - res.hpPenalty);
      }
      if (res.hullPenalty && beforeIceStatus) {
        normalizeBeforeIceStatus(beforeIceStatus);
        beforeIceStatus.hull = Math.max(0, (beforeIceStatus.hull ?? 100) - res.hullPenalty);
      }
      if (res.foodPenalty) {
        expedition.inventory.spendFood(res.foodPenalty);
        expedition.state.inventory = expedition.inventory.getState();
      }
      worldCallouts.spawn(
        expedition.state.x,
        1.6,
        expedition.state.y,
        res.hullPenalty ? `-${res.hpPenalty ?? 18} HP / -${res.hullPenalty} Hull` : `-${res.hpPenalty ?? 18} HP`,
        'hazard',
      );
      hud.showToast(res.headline, res.detail, 'hazard');
      fieldPullBar.render(fieldPullSession, res.detail);
      if (
        (expedition.state.health && expedition.state.health.hp <= 0) ||
        (beforeIceStatus && (beforeIceStatus.hull ?? 100) <= 0)
      ) {
        clearFieldOpsState();
        openBeforeIceEnd(
          'lost',
          'EXPEDITION LOST',
          (beforeIceStatus?.hull ?? 100) <= 0
            ? 'The vessel hull gave out during a deep submerged breach.'
            : 'A catastrophic excavation collapse brought the survey to an end.',
        );
        return;
      }
      syncHud();
      return;
    }

    if (res.lockedLayer3) {
      audio.playHazard();
      fieldPullBar.render(fieldPullSession, res.detail);
      hud.showToast(res.headline, res.detail, 'hazard');
      return;
    }

    if (res.ok) {
      if (res.decodedTablet) {
        audio.playSolsticeChord();
        if (beforeIceStatus.triangulated) {
          audio.playCourtFanfare(true, false);
        }
        renderer.updateDirtyChunks(world.consumeDirtyChunks());
        renderer.refreshMegaliths(beforeIceStatus.triangulated);
        renderer.refreshStructures();
        let curioSuffix = '';
        if (canRecordMeta()) {
          const mRes = recordMilestone(metaArchive, { megalithsDecodedDelta: 1 });
          metaArchive = mRes.state;
          if (mRes.newCurios.length > 0) {
            curioSuffix = ` · ★ Curio: ${mRes.newCurios.map((c) => c.name).join(', ')}`;
          }
        }
        worldCallouts.spawn(
          expedition.state.x,
          1.9,
          expedition.state.y,
          '★ TABLET DECODED!',
          'discovery',
        );
        const tc = getFieldPullCoords(fieldPullTarget);
        journal.addEntry({
          dateLabel: clock.getDateLabel(),
          category: 'discovery',
          title: fieldPullSession.siteName.toUpperCase(),
          detail: res.detail,
          x: tc.x,
          y: tc.y,
        });
        hud.showToast(res.headline, `${res.detail}${curioSuffix}`, 'discovery');
        fieldPullSession = null;
        fieldPullTarget = null;
        fieldPullBar.close();
        syncHud();
        return;
      } else if (fieldPullSession.currentLayer === 3) {
        if (res.goldAdded && res.goldAdded > 0) {
          worldCallouts.spawn(expedition.state.x, 1.5, expedition.state.y, `+£${res.goldAdded}`, 'gold');
        }
        if (res.credAdded && res.credAdded > 0) {
          worldCallouts.spawn(expedition.state.x, 2.0, expedition.state.y, `+${res.credAdded} Cred`, 'cred');
        }
        // Auto-bank & close after clearing Layer 3 so it takes 3 X presses total
        handleExtractFieldPull();
        return;
      } else {
        audio.playFieldPullTension(fieldPullSession.currentLayer as 1 | 2 | 3, fieldPullSession.hazard);
        if (res.goldAdded && res.goldAdded > 0) {
          worldCallouts.spawn(expedition.state.x, 1.5, expedition.state.y, `+£${res.goldAdded}`, 'gold');
        }
        if (res.credAdded && res.credAdded > 0) {
          worldCallouts.spawn(expedition.state.x, 2.0, expedition.state.y, `+${res.credAdded} Cred`, 'cred');
        }
      }
      fieldPullBar.render(fieldPullSession, res.detail);
      syncHud();
    }
  };

  fieldPullBar = new FieldPullBar(hudHost, {
    onPushDeeper: handlePushFieldPull,
    onExtract: handleExtractFieldPull,
  });

  const handleExcavateMegalith = (): void => {
    if (activeEpisodeId !== 'before-the-ice' || !beforeIceStatus) return;
    if (fieldPullSession && fieldPullBar.isOpen()) {
      if (fieldPullSession.active && !fieldPullSession.collapsed && fieldPullSession.currentLayer < 3) {
        handlePushFieldPull();
      } else {
        handleExtractFieldPull();
      }
      return;
    }

    const megSites = world.data.megalithSites ?? [];
    let bestMeg = null;
    let bestMegDist = 2.6;
    for (const s of megSites) {
      if (s.decoded) continue;
      const d = world.distanceTiles(expedition.state.x, expedition.state.y, s.x, s.y);
      if (d <= bestMegDist) {
        bestMeg = s;
        bestMegDist = d;
      }
    }

    let target: FieldPullTarget | null = null;
    if (bestMeg) {
      target = { kind: 'megalith', site: bestMeg };
    } else {
      const nearbySite = expedition.findNearbyFieldSite(2.4);
      if (nearbySite) {
        target = { kind: 'field_site', site: nearbySite };
      } else {
        const nearbyQuarry = expedition.findNearbyQuarry(2.4);
        if (nearbyQuarry) {
          target = { kind: 'quarry', mine: nearbyQuarry };
        }
      }
    }

    if (!target) {
      audio.playHazard();
      hud.showToast(
        'NO SITE NEARBY',
        'Pulse (Q) to locate megalithic sites or field anomalies, then approach to survey.',
        'hazard',
      );
      return;
    }

    fieldPullTarget = target;
    fieldPullSession = createFieldPullSession(
      target,
      expedition.inventory,
      clock.getState(),
      beforeIceStatus,
    );
    audio.playCompassTick();
    fieldPullBar.open(fieldPullSession);
    maybeShowTip('ep3_field_pull');
    // Pull Layer 1 immediately on first X press (cuts total presses from 5 to 3)
    handlePushFieldPull();
  };

  const getNearbyCacheHut = (): Structure | null =>
    world.findNearbyStructure(expedition.state.x, expedition.state.y, 1.8, 'CACHE_HUT');

  const syncLivingstoneStatus = (): void => {
    if (activeEpisodeId !== 'livingstone' || !livingstoneStatus) return;
    const rc = countDiscoveredRumors(rumorGraph);
    livingstoneStatus.cluesFound = rc.found;
    livingstoneStatus.totalClues = rc.total;
    const tomb = world.data.settlements.find((s) => s.cultureCode === CultureId.INCA_CAPITAL);
    if (tomb?.discovered) {
      livingstoneStatus.tombDiscovered = true;
    }
    const sites = world.data.fieldSites ?? [];
    livingstoneStatus.totalSites = sites.length;
    livingstoneStatus.sitesCollected = sites.filter((s) => s.collected).length;
    const relicsInPack = expedition.inventory.raw.items.filter((i) => i.kind === 'relic').length;
    livingstoneStatus.relicsArchived = Math.max(
      livingstoneStatus.relicsArchived,
      relicsInPack + (livingstoneStatus.relicTurnedIn ? 1 : 0),
    );
    livingstoneStatus.health = expedition.state.health
      ? { ...expedition.state.health }
      : createInitialExplorerHealth();
    livingstoneStatus.score =
      expedition.state.scores.land +
      expedition.state.scores.rivers +
      expedition.state.scores.natives +
      expedition.state.scores.mines +
      expedition.state.scores.special +
      expedition.inventory.raw.gold;
    livingstoneStatus.expired =
      !expedition.state.alive && clock.getState().year > activeDef.endYear;
  };

  const openLivingstoneEnd = (
    outcome: 'victory' | 'out_of_time' | 'lost',
    headline: string,
    detail: string,
  ): void => {
    syncLivingstoneStatus();
    if (!livingstoneStatus) return;
    closeOverlaysForEndModal();
    pauseForModal();
    wasPausedBeforeModal = true;
    if (outcome === 'victory') {
      audio.playCourtFanfare(true, false);
    } else {
      audio.playHazard();
    }
    if (!runOutcomeRecorded && canRecordMeta()) {
      runOutcomeRecorded = true;
      const runRes = recordRunOutcome(metaArchive, {
        episodeId: 'livingstone',
        victory: outcome === 'victory',
        score: livingstoneStatus.score,
        royalRelicRecovered: livingstoneStatus.relicRecovered,
      });
      metaArchive = runRes.state;
      if (runRes.newCurios.length > 0) {
        hud.showToast('ATLAS CURIO UNLOCKED', runRes.newCurios.map((c) => `${c.icon} ${c.name}`).join(' · '), 'discovery');
      }
    }
    expeditionEndModal.open({
      outcome,
      headline,
      detail,
      year: clock.getState().year,
      status: { ...livingstoneStatus, health: { ...livingstoneStatus.health } },
      discoveredCounts: world.getDiscoveredCounts(),
      gold: expedition.inventory.raw.gold,
    });
    syncHud();
  };

  const syncHud = (): void => {
    syncLivingstoneStatus();
    syncBeforeIceStatus();
    const zoom = renderer.getZoomState();
    const cs = campaign.getState();
    const snap = expedition.buildHudSnapshot(fogEnabled, zoom.isWorldMap, audio.isMuted(), {
      rankTitle:
        activeEpisodeId === 'before-the-ice'
          ? (beforeIceStatus?.rankTitle ?? 'Dismissed Fringe')
          : activeEpisodeId === 'livingstone'
            ? 'Explorer'
            : cs.rankTitle,
      treasuryGold: isModernEpisode(activeEpisodeId) ? expedition.inventory.raw.gold : cs.treasuryGold,
      difficulty: cs.difficulty,
      hasPubSave:
        cachedSaveEpisode === activeEpisodeId
          ? cachedHasPubSave
          : refreshCachedPubSave(activeEpisodeId),
      inEurope: activeEpisodeId === 'columbus' ? cs.inEurope : false,
      livingstoneStatus: activeEpisodeId === 'livingstone' ? livingstoneStatus : null,
      beforeIceStatus: activeEpisodeId === 'before-the-ice' ? beforeIceStatus : null,
      bathymetryActive: Boolean(beforeIceStatus?.bathymetryActive),
    });
    hud.update({
      ...snap,
      sceneMode,
      musicMuted: audio.isMusicMuted(),
      tipsEnabled: tips.isEnabled(),
    });
  };

  const openPackModal = (): void => {
    if (!isModernEpisode(activeEpisodeId)) return;
    if (
      returnModal.isOpen() ||
      portModal.isOpen() ||
      titleScreen.isOpen() ||
      expeditionEndModal.isOpen()
    ) {
      return;
    }
    if (packModal.isOpen()) {
      packModal.close();
      restorePauseAfterModal();
      syncHud();
      return;
    }
    pauseForModal();
    packModal.open();
    syncHud();
  };

  const enterColonialPort = (hub: Structure): void => {
    if (!isModernEpisode(activeEpisodeId)) return;
    pauseForModal();
    const isEp3 = activeEpisodeId === 'before-the-ice';
    colonialPort = new EuropeWaterfrontController(isEp3 ? 'london' : 'zanzibar', hub.label);
    colonialPort.resetAtBuilding(null);
    setSceneMode('europe');
    waterfrontBar.open(colonialPort.state);
    audio.playSteamWhistle();
    hud.showToast(
      hub.label.toUpperCase(),
      isEp3
        ? 'Visit Expedition Outfitter, Antiquarian Congress, Harbor Hotel, Charter Office, or Pier.'
        : 'Walk to Society Outfitter, Hall, Harbor Inn, Ticket Office, or Steamer Pier.',
      'discovery',
    );
    syncHud();
  };

  const openPortModal = (): void => {
    if (!isModernEpisode(activeEpisodeId)) return;
    if (
      returnModal.isOpen() ||
      packModal.isOpen() ||
      activeVillage ||
      titleScreen.isOpen() ||
      expeditionEndModal.isOpen()
    ) {
      return;
    }
    if (portModal.isOpen()) {
      portModal.close();
      restorePauseAfterModal();
      syncHud();
      return;
    }
    const hub = getNearbyLivingstoneHub();
    if (hub && sceneMode === 'overworld') {
      enterColonialPort(hub);
      return;
    }
    pauseForModal();
    portModal.open(hub ? 'trade' : 'save');
    syncHud();
  };

  const handleTakeBearings = (): void => {
    if (!isModernEpisode(activeEpisodeId)) return;
    const latestClue = rumorGraph.filter((n) => n.discovered).slice(-1)[0] ?? null;
    const entry = expedition.takeBearings(
      latestClue
        ? { title: latestClue.targetLabel, x: latestClue.targetX, y: latestClue.targetY }
        : null,
    );
    audio.playCompassTick();
    hud.showToast('COMPASS BEARINGS', entry.detail, 'discovery');
    syncHud();
  };

  const openTitleMenu = (): void => {
    if (loadingEpisode) return;
    if (activeVillage) closeVillageScene(false);
    clearFieldOpsState();
    transferModal.close();
    returnModal.close();
    encounterModal.close();
    europeModal.close();
    packModal.close();
    portModal.close();
    expeditionEndModal.close();
    waterfrontBar.close();
    expedition.setDemoMode(false);
    observerVillagePhase = null;
    observerVillageTimer = 0;
    observerEuropeTimer = 0;
    if (!clock.getState().paused) clock.togglePause();
    hud.setVisible(false);
    titleScreen.open();
    syncMusicMode();
  };

  const loadEpisodeFresh = async (
    episodeId: EpisodeId,
    worldMode: 'historical' | 'procedural',
    seed: string,
    difficulty: DifficultyLevel,
    demoMode: boolean,
    charterId?: CharterPerkId,
  ): Promise<void> => {
    if (loadingEpisode) return;
    loadingEpisode = true;
    try {
      await loadEpisodeFreshInner(episodeId, worldMode, seed, difficulty, demoMode, charterId);
    } finally {
      loadingEpisode = false;
    }
  };

  const loadEpisodeFreshInner = async (
    episodeId: EpisodeId,
    worldMode: 'historical' | 'procedural',
    seed: string,
    difficulty: DifficultyLevel,
    demoMode: boolean,
    charterId?: CharterPerkId,
  ): Promise<void> => {
    activeEpisodeId = episodeId;
    activeCharterId = charterId ?? metaArchive.selectedCharter;
    runOutcomeRecorded = false;
    runCheatUsed = false;
    runDemoUsed = demoMode;
    const activeCharter = getCharterDef(activeCharterId);
    const applyCharterToStart = (): void => {
      const inv = expedition.inventory;
      if (activeCharter.startingGoldMultiplier < 1.0) {
        if (episodeId === 'columbus') {
          const tGold = campaign.getState().treasuryGold;
          const delta = Math.round(tGold * (1 - activeCharter.startingGoldMultiplier));
          if (delta > 0) campaign.adjustTreasuryGold(-delta);
        } else if (inv.raw.gold > 0) {
          const delta = Math.round(inv.raw.gold * (1 - activeCharter.startingGoldMultiplier));
          if (delta > 0) inv.spendGold(delta);
        }
      }
      if (activeCharter.startingFoodMultiplier > 1.0 && inv.raw.foodWeeks > 0) {
        const bonus = Math.round(inv.raw.foodWeeks * (activeCharter.startingFoodMultiplier - 1));
        if (bonus > 0) inv.addFood(bonus);
      }
      if (activeCharter.bonusTradeGoods > 0) {
        if (episodeId === 'columbus') {
          inv.addGoods(activeCharter.bonusTradeGoods);
        } else {
          inv.addItem({
            id: `charter-beads-${Date.now()}`,
            name: 'Envoy Trade Beads',
            kind: 'gift',
            weight: 2,
            value: 20,
            tags: ['gift'],
          });
        }
      }
      expedition.state.inventory = inv.getState();
      if (activeCharter.revealBonus > 0) {
        const baseReveal = expedition.state.mode === 'ship' ? 8 : 6;
        world.revealRadius(
          Math.floor(expedition.state.x),
          Math.floor(expedition.state.y),
          baseReveal + activeCharter.revealBonus,
        );
      }
      if (activeCharter.id !== 'standard') {
        journal.addEntry({
          dateLabel: clock.getDateLabel(),
          category: 'diary',
          title: `Active Charter: ${activeCharter.name}`,
          detail: `${activeCharter.bonus} (${activeCharter.tradeoff}).`,
        });
      }
    };
    clearFieldOpsState();
    tips.configureForDifficulty(difficulty);
    fogEnabled = true;
    wasPausedBeforeModal = false;
    refreshCachedPubSave(episodeId);
    renderer.setFogEnabled(true);
    renderer.setBathymetryLens(false);
    const targetSeed =
      seed.trim() ||
      (episodeId === 'before-the-ice'
        ? 'ANCIENT-1920'
        : episodeId === 'livingstone'
          ? 'INTERIOR-1890'
          : 'NEW-WORLD-1492');
    currentWorldMode = worldMode;
    currentSeed = targetSeed;

    if (episodeId === 'before-the-ice') {
      const nextData = await loadBeforeIceWorld({
        mode: worldMode,
        seed: targetSeed,
      });
      world = new WorldMap(nextData);
      const startHub = world.data.structures.find((s) => s.id === 'port-london') ?? world.data.structures[0];
      const epDef: GameDefinition = startHub
        ? { ...BEFORE_THE_ICE_DEF, homePortCoords: { x: startHub.x, y: startHub.y } }
        : BEFORE_THE_ICE_DEF;
      activeDef = epDef;
      rumorGraph = buildBeforeIceRumorGraph(world, new SeededRng(`bi-rumors-${targetSeed}`));
      livingstoneStatus = null;
      beforeIceStatus = createInitialBeforeIceStatus(world, epDef.endYear);
      colonialPort = null;
      pendingNegotiation = null;
      journal.clear();
      clock.setState({
        year: epDef.startYear,
        month: 4,
        week: 0,
        totalWeeks: 0,
        speed: 1,
        paused: false,
        endYear: epDef.endYear,
      });
      currentMonth = 4;
      expedition = new ExpeditionController(world, epDef, events, journal, clock);
      campaign.setDifficulty(difficulty);
      applyCharterToStart();
      journal.addEntry({
        dateLabel: clock.getDateLabel(),
        category: 'diary',
        title: 'London Quay — 1920 World Survey',
        detail:
          'Circumnavigate the globe, gather flood myths, acquire Bathymetry Charts (G) & expedition gear, decode 5+ Star-Tablets at megaliths (X), and present your dossier at London Quay before 1939.',
        x: Math.floor(expedition.state.x),
        y: Math.floor(expedition.state.y),
      });
      renderer.setWorld(world, epDef);
      renderer.setMonth(currentMonth);
      renderer.setFogEnabled(fogEnabled);
      renderer.refreshMegaliths(false);
      renderer.setParty(expedition.state);
      world.consumeDirtyChunks();
      setSceneMode('overworld');
      syncVillageVisibility();
      titleScreen.close();
      hud.setVisible(true);
      if (demoMode) {
        expedition.setDemoMode(true);
        hud.showToast('OBSERVER (DEMO)', 'Automated 1920 global survey engaged.', 'discovery');
      } else if (startHub) {
        audio.playSaveChime();
        enterColonialPort(startHub);
        maybeShowTip('first_port_town');
      } else {
        audio.playSaveChime();
        hud.showToast(
          'EPISODE III: BEFORE THE ICE',
          'London Quay (1920) — Press Q to Pulse, G for −120m Lens, X to Survey, I for Pack, P for Port.',
          'discovery',
        );
        maybeShowTip('ep3_sonar_pulse');
      }
      syncHud();
      return;
    }

    if (episodeId === 'livingstone') {
      beforeIceStatus = null;
      activeDef = LIVINGSTONE_DEF;
      const nextData = await loadLivingstoneWorld({
        mode: worldMode,
        seed: targetSeed,
      });
      world = new WorldMap(nextData);
      const startHub = world.data.structures.find((s) => s.kind === 'PORT') ?? world.data.structures[0];
      const epDef: GameDefinition = startHub
        ? { ...LIVINGSTONE_DEF, homePortCoords: { x: startHub.x, y: startHub.y } }
        : LIVINGSTONE_DEF;
      activeDef = epDef;
      rumorGraph = buildRumorGraph(world, new SeededRng(`rumors-${targetSeed}`));
      livingstoneStatus = {
        relicRecovered: false,
        relicTurnedIn: false,
        relicName: ROYAL_TOMB_RELIC.name,
        tombDiscovered: false,
        cluesFound: 0,
        totalClues: rumorGraph.length,
        deadlineYear: epDef.endYear,
        expired: false,
        victory: false,
        relicsArchived: 0,
        sitesCollected: 0,
        totalSites: world.data.fieldSites?.length ?? 0,
        health: createInitialExplorerHealth(),
        score: 0,
      };
      colonialPort = null;
      pendingNegotiation = null;
      journal.clear();
      clock.setState({
        year: epDef.startYear,
        month: 4,
        week: 0,
        totalWeeks: 0,
        speed: 1,
        paused: false,
        endYear: epDef.endYear,
      });
      currentMonth = 4;
      expedition = new ExpeditionController(world, epDef, events, journal, clock);
      campaign.setDifficulty(difficulty);
      applyCharterToStart();
      journal.addEntry({
        dateLabel: clock.getDateLabel(),
        category: 'diary',
        title: 'Arrival at Zanzibar Quay (1890)',
        detail:
          'Find the Hidden Royal Tomb and recover the Golden Scepter of the Rift before 1895. Open your Pack (I) to hold trade gifts, talk to village elders for clues, and take compass bearings (B).',
        x: Math.floor(expedition.state.x),
        y: Math.floor(expedition.state.y),
      });
      renderer.setWorld(world, epDef);
      renderer.setMonth(currentMonth);
      renderer.setFogEnabled(fogEnabled);
      renderer.setParty(expedition.state);
      world.consumeDirtyChunks();
      setSceneMode('overworld');
      syncVillageVisibility();
      titleScreen.close();
      hud.setVisible(true);
      if (demoMode) {
        expedition.setDemoMode(true);
        hud.showToast('OBSERVER (DEMO)', 'Automated interior trek engaged.', 'discovery');
      } else if (startHub) {
        audio.playSaveChime();
        enterColonialPort(startHub);
        maybeShowTip('first_port_town');
      } else {
        audio.playSaveChime();
        hud.showToast(
          'EPISODE II: LIVINGSTONE',
          'Coastal Port — Press I for Pack, B for Bearings, P for Port.',
          'discovery',
        );
        maybeShowTip('ep2_pack_and_bearings');
      }
      syncHud();
      return;
    }

    // Episode I: Columbus
    activeDef = COLUMBUS_DEF;
    rumorGraph = [];
    livingstoneStatus = null;
    beforeIceStatus = null;
    const nextData = await loadColumbusWorld({
      mode: worldMode,
      seed: targetSeed,
    });
    world = new WorldMap(nextData);
    journal.clear();
    clock.setState({
      year: COLUMBUS_DEF.startYear,
      month: 4,
      week: 0,
      totalWeeks: 0,
      speed: 1,
      paused: true,
      endYear: COLUMBUS_DEF.endYear,
    });
    currentMonth = 4;
    expedition = new ExpeditionController(world, COLUMBUS_DEF, events, journal, clock);
    campaign.startNewCampaignInEurope(
      expedition.state,
      expedition.inventory,
      world,
      difficulty,
    );
    applyCharterToStart();
    expedition.restoreExpeditionState({ ...expedition.state });
    journal.addEntry({
      dateLabel: clock.getDateLabel(),
      category: 'diary',
      title: 'Royal Commission — Seville, 1492',
      detail:
        `Docked on the Spanish waterfront with ${expedition.inventory.raw.ships} ships, ${expedition.inventory.raw.men} men, ${Math.round(expedition.inventory.raw.foodWeeks)} weeks of food, ${expedition.inventory.raw.goods} trade goods, and ${campaign.getState().treasuryGold}g in your treasury. Visit the Outfitters, Palace, Home, or Pub, or board your flagship to set sail.`,
    });
    renderer.setWorld(world, COLUMBUS_DEF);
    renderer.setMonth(currentMonth);
    renderer.setFogEnabled(fogEnabled);
    renderer.setParty(expedition.state);
    world.consumeDirtyChunks();
    lastEuropeBuilding = 'palace';
    waterfront.resetAtBuilding('palace');
    setSceneMode('europe');
    syncVillageVisibility();

    titleScreen.close();
    hud.setVisible(true);

    if (demoMode) {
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
    syncHud();
  };

  const openEuropeModal = (tab?: EuropeTab): void => {
    if (isModernEpisode(activeEpisodeId)) {
      openPortModal();
      return;
    }
    if (titleScreen.isOpen() || expeditionEndModal.isOpen() || returnModal.isOpen()) return;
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

  const buildLivingstoneSaveExtras = () =>
    activeEpisodeId === 'before-the-ice'
      ? {
          rumorGraph,
          beforeIceMeta: beforeIceStatus ? { ...beforeIceStatus } : undefined,
        }
      : activeEpisodeId === 'livingstone'
        ? {
            rumorGraph,
            livingstoneMeta: livingstoneStatus
              ? {
                  relicRecovered: livingstoneStatus.relicRecovered,
                  relicTurnedIn: livingstoneStatus.relicTurnedIn,
                  relicsArchived: livingstoneStatus.relicsArchived,
                  tombDiscovered: livingstoneStatus.tombDiscovered,
                  victory: livingstoneStatus.victory,
                  expired: livingstoneStatus.expired,
                }
              : undefined,
          }
        : {};

  const applyImportedSnapshot = async (
    snapshot: NonNullable<ReturnType<typeof loadPubQuest>>,
    targetEpisodeId: EpisodeId = activeEpisodeId,
  ): Promise<{ ok: boolean; error?: string }> => {
    if (loadingEpisode) {
      return { ok: false, error: 'Already loading another expedition.' };
    }
    if (!snapshot || snapshot.version !== 1 || !snapshot.worldMeta) {
      return { ok: false, error: 'Save snapshot is missing or invalid.' };
    }
    if (snapshot.worldMeta.episodeId && snapshot.worldMeta.episodeId !== targetEpisodeId) {
      return {
        ok: false,
        error: `Save file belongs to "${snapshot.worldMeta.episodeId}", not "${targetEpisodeId}".`,
      };
    }
    const targetDef =
      targetEpisodeId === 'before-the-ice'
        ? BEFORE_THE_ICE_DEF
        : targetEpisodeId === 'livingstone'
          ? LIVINGSTONE_DEF
          : COLUMBUS_DEF;
    if (
      snapshot.worldMeta.width !== targetDef.defaultWidth ||
      snapshot.worldMeta.height !== targetDef.defaultHeight
    ) {
      return { ok: false, error: 'Save dimensions do not match the selected episode map.' };
    }
    let decodedFog: Uint8Array;
    try {
      decodedFog = decodeUint8Rle(snapshot.fogRle, targetDef.defaultWidth * targetDef.defaultHeight);
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to decode fog data.',
      };
    }

    loadingEpisode = true;
    try {
      const nextSeed =
        snapshot.worldMeta.seed ??
        (targetEpisodeId === 'before-the-ice'
          ? 'ANCIENT-1920'
          : targetEpisodeId === 'livingstone'
            ? 'INTERIOR-1890'
            : 'NEW-WORLD-1492');
      const nextDef =
        targetEpisodeId === 'before-the-ice'
          ? BEFORE_THE_ICE_DEF
          : targetEpisodeId === 'livingstone'
            ? LIVINGSTONE_DEF
            : COLUMBUS_DEF;

      let nextData;
      try {
        nextData =
          targetEpisodeId === 'before-the-ice'
            ? await loadBeforeIceWorld({ mode: snapshot.worldMeta.mode, seed: nextSeed })
            : targetEpisodeId === 'livingstone'
              ? await loadLivingstoneWorld({ mode: snapshot.worldMeta.mode, seed: nextSeed })
              : await loadColumbusWorld({ mode: snapshot.worldMeta.mode, seed: nextSeed });
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to load episode world.',
        };
      }

      // Stage into isolated instances before mutating live session state or closing overlays
      const nextWorld = new WorldMap(nextData);
      const nextClock = new SimulationClock(nextDef.startYear, nextDef.endYear, 4);
      const nextJournal = new ClueJournal();
      const nextCampaign = new CampaignController(campaign.getState().difficulty);
      const stagingEvents = new EventBus<EngineEvent>();
      const nextExpedition = new ExpeditionController(
        nextWorld,
        nextDef,
        stagingEvents,
        nextJournal,
        nextClock,
        undefined,
        { skipInitialScan: true },
      );
      const nextRumorGraph =
        targetEpisodeId === 'before-the-ice'
          ? buildBeforeIceRumorGraph(nextWorld, new SeededRng(`bi-rumors-${nextSeed}`))
          : targetEpisodeId === 'livingstone'
            ? buildRumorGraph(nextWorld, new SeededRng(`rumors-${nextSeed}`))
            : [];

      const res = applySaveSnapshot(snapshot, {
        world: nextWorld,
        clock: nextClock,
        expedition: nextExpedition,
        campaign: nextCampaign,
        journal: nextJournal,
        rumorGraph: isModernEpisode(targetEpisodeId) ? nextRumorGraph : undefined,
        expectedEpisodeId: targetEpisodeId,
        predecodedFog: decodedFog,
      });
      if (!res.ok) return res;

      // Close active overlays against the outgoing episode before mutating globals
      if (activeVillage) closeVillageScene(false);
      clearFieldOpsState();
      waterfrontBar.close();
      portModal.close();
      packModal.close();
      transferModal.close();
      expeditionEndModal.close();

      // Commit staged state atomically
      activeEpisodeId = targetEpisodeId;
      activeDef = nextDef;
      currentWorldMode = snapshot.worldMeta.mode;
      currentSeed = nextSeed;
      colonialPort = null;
      pendingNegotiation = null;

      world = nextWorld;
      campaign.setState(nextCampaign.getState());
      tips.configureForDifficulty(nextCampaign.getState().difficulty);
      journal.clear();
      const restoredEntries = nextJournal.getEntries();
      for (let i = restoredEntries.length - 1; i >= 0; i--) {
        journal.addEntry({ ...restoredEntries[i] });
      }
      expedition = new ExpeditionController(
        world,
        activeDef,
        events,
        journal,
        clock,
        undefined,
        { skipInitialScan: true },
      );
      expedition.setExploredMacroTiles(nextExpedition.getExploredMacroTiles());
      expedition.restoreExpeditionState(nextExpedition.state);
      rumorGraph = nextRumorGraph;

      if (targetEpisodeId === 'before-the-ice') {
        livingstoneStatus = null;
        beforeIceStatus = snapshot.beforeIceMeta
          ? normalizeBeforeIceStatus({ ...snapshot.beforeIceMeta })
          : createInitialBeforeIceStatus(world, BEFORE_THE_ICE_DEF.endYear);
        recalcBeforeIceStatus(beforeIceStatus, world, expedition.inventory);
        expedition.setAllowPolarWaters(hasEquippedRig(beforeIceStatus, 'reinforced_ice_bow'));
      } else if (targetEpisodeId === 'livingstone') {
        beforeIceStatus = null;
        const rc = countDiscoveredRumors(rumorGraph);
        const sites = world.data.fieldSites ?? [];
        const sitesCollected = sites.filter((s) => s.collected).length;
        const tomb = world.data.settlements.find((s) => s.cultureCode === CultureId.INCA_CAPITAL);
        const meta = snapshot.livingstoneMeta;
        const hasRelic = snapshot.expedition.inventory.items.some((i) =>
          i.tags.includes('royal_relic'),
        );
        livingstoneStatus = {
          relicRecovered: meta ? meta.relicRecovered : hasRelic,
          relicTurnedIn: meta ? meta.relicTurnedIn : false,
          relicName: ROYAL_TOMB_RELIC.name,
          tombDiscovered: meta ? meta.tombDiscovered : Boolean(tomb?.discovered),
          cluesFound: rc.found,
          totalClues: rc.total,
          deadlineYear: LIVINGSTONE_DEF.endYear,
          expired: meta ? meta.expired : false,
          victory: meta ? meta.victory : false,
          relicsArchived: meta ? meta.relicsArchived : 0,
          sitesCollected,
          totalSites: sites.length,
          health: expedition.state.health ?? createInitialExplorerHealth(),
          score: 0,
        };
      } else {
        livingstoneStatus = null;
        beforeIceStatus = null;
      }

      refreshCachedPubSave(targetEpisodeId);
      activeCharterId = isCharterId(snapshot.charterId) ? snapshot.charterId : 'standard';
      runOutcomeRecorded = Boolean(snapshot.metaFlags?.outcomeRecorded);
      runCheatUsed = Boolean(snapshot.metaFlags?.cheatUsed);
      runDemoUsed = Boolean(snapshot.metaFlags?.demoUsed);
      const nextBathymetry =
        targetEpisodeId === 'before-the-ice' && beforeIceStatus
          ? beforeIceStatus.bathymetryActive
          : false;
      const nextTriangulated =
        targetEpisodeId === 'before-the-ice' && beforeIceStatus
          ? beforeIceStatus.triangulated
          : false;
      fogEnabled = true;
      renderer.setFogEnabled(true);
      currentMonth = nextClock.getState().month;
      renderer.setMonth(currentMonth);
      renderer.setWorld(world, activeDef, { bathymetryLens: nextBathymetry });
      renderer.refreshMegaliths(nextTriangulated);
      world.consumeDirtyChunks();
      renderer.setParty(expedition.state);
      // Sync clock last so synchronous clockTick listeners see committed world/expedition/renderer state
      clock.setState(nextClock.getState());
      expedition.syncClockCursor();
      audio.playSaveChime();
      if (activeEpisodeId === 'columbus' && campaign.getState().inEurope) {
        openWaterfrontScene('pub');
      } else {
        if (europeModal.isOpen()) europeModal.close();
        setSceneMode('overworld');
        syncVillageVisibility();
        syncHud();
      }
      return { ok: true };
    } finally {
      loadingEpisode = false;
    }
  };

  const openTransferModal = (): void => {
    if (titleScreen.isOpen() || expeditionEndModal.isOpen()) return;
    if (isModernEpisode(activeEpisodeId)) {
      openPackModal();
      return;
    }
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

  const openEncounterModal = (settlementId?: number, fromObserver = false): void => {
    if (returnModal.isOpen() || transferModal.isOpen() || europeModal.isOpen()) return;
    if (encounterModal.isOpen() || activeVillage) return;
    const session = expedition.openEncounter(settlementId);
    if (!session) {
      audio.playHazard();
      hud.showToast('NO VILLAGE NEARBY', 'Approach a native village to make contact.', 'hazard');
      return;
    }
    const charterMoodBonus = getCharterDef(activeCharterId).initialVillageMoodBonus;
    if (charterMoodBonus > 0) {
      session.applyInitialMoodBonus(charterMoodBonus);
    }
    const st = session.getState();
    wasPausedBeforeVillage = clock.getState().paused;
    if (!clock.getState().paused) {
      clock.togglePause();
    }
    if (!fromObserver) {
      expedition.setDemoMode(false);
    }
    audio.playVillageEnter(st.cultureCode);
    if (!fromObserver) {
      maybeShowTip('first_village');
    }

    const rng = new SeededRng(`village-${st.settlementId}-${villageRngSeq++}`);
    activeVillage = new VillageSceneController(session, activeDef, rng, {
      getPlayerMen: () => expedition.inventory.raw.men,
      getPlayerHp: () => (expedition.state.health ? expedition.state.health.hp : null),
      onPlayerHpDamage: (amount) => {
        if (!expedition.state.health) return 0;
        const nextHp = Math.max(0, expedition.state.health.hp - amount);
        expedition.state.health.hp = nextHp;
        return nextHp;
      },
      onBump: (alarm, message, triggeredCombat) => {
        events.emit({
          type: 'villageBump',
          settlementId: st.settlementId,
          alarm,
          message,
        });
        if (triggeredCombat) {
          audio.playCombat(false);
          const combatMsg = activeDef.actionPolicy.allowConquest
            ? 'Warriors draw their weapons! Press Space to strike.'
            : 'Warriors turn hostile! Press Space to defend yourself, Amaze to stun, or walk to the edge to retreat.';
          hud.showToast('VILLAGE ALARM!', combatMsg, 'hazard');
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
    if (fromObserver) {
      observerVillagePhase = 'approach';
      observerVillageTimer = 0;
      activeVillage.setTarget(0, 2.0);
      hud.showToast('OBSERVER · VISITING VILLAGE', `Approaching ${st.settlementName}...`, 'discovery');
    } else {
      observerVillagePhase = null;
      observerVillageTimer = 0;
    }
    villageBar.open(st, activeVillage.state, expedition.inventory.getState(), {
      canExcavateRelic:
        activeEpisodeId === 'livingstone' &&
        st.cultureCode === CultureId.INCA_CAPITAL &&
        Boolean(livingstoneStatus && !livingstoneStatus.relicRecovered),
    });
    syncHud();
  };

  const closeVillageScene = (retreat = false): void => {
    if (!activeVillage) return;
    const ctrl = activeVillage;
    activeVillage = null;
    pendingNegotiation = null;
    observerVillagePhase = null;
    observerVillageTimer = 0;
    if (!ctrl.state.exited) {
      ctrl.leave(retreat);
    }
    villageBar.close();
    expedition.closeEncounter();
    setSceneMode('overworld');
    if (expedition.isDemoMode()) {
      expedition.clearWaypoint();
    }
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
      packModal.close();
      portModal.close();
      expeditionEndModal.close();
      if (activeVillage) {
        closeVillageScene(false);
      }
      if (encounterModal.isOpen()) {
        encounterModal.close();
        expedition.closeEncounter();
      }
      await loadEpisodeFresh(
        activeEpisodeId,
        mode,
        seed,
        campaign.getState().difficulty,
        false,
      );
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
    onOpenPack: () => {
      audio.unlock();
      openPackModal();
    },
    onTakeBearings: () => {
      audio.unlock();
      handleTakeBearings();
    },
    onOpenPort: () => {
      audio.unlock();
      openPortModal();
    },
    onOpenTitleMenu: () => {
      audio.unlock();
      audio.playUiClick();
      openTitleMenu();
    },
    onToggleMusic: () => {
      audio.unlock();
      audio.setMusicMuted(!audio.isMusicMuted());
      audio.playUiClick();
      syncHud();
    },
    onToggleTips: () => {
      audio.unlock();
      const next = !tips.isEnabled();
      tips.setEnabled(next);
      if (!next) tipsBanner.hide();
      audio.playUiClick();
      syncHud();
    },
    onDiaryEntryClick: (x, y, title) => {
      audio.unlock();
      expedition.setWaypoint(x, y);
      audio.playCompassTick();
      hud.showToast('COURSE SET', `Steering toward ${title} (${Math.round(x)}, ${Math.round(y)}).`, 'discovery');
      syncHud();
    },
    onCollectFieldSite: () => {
      audio.unlock();
      const res = expedition.collectNearbyFieldSite();
      if (res.ok) {
        audio.playRelicFound();
        renderer.refreshStructures();
        hud.showToast(
          res.site ? res.site.label.toUpperCase() : 'SITE DISCOVERED',
          res.message,
          'discovery',
        );
      } else {
        audio.playHazard();
        hud.showToast('NOTHING TO COLLECT', res.message, 'hazard');
      }
      syncHud();
    },
    onRestCamp: () => {
      audio.unlock();
      const res = expedition.restAtCamp('camp');
      if (res.ok) {
        audio.playRestHeal();
        hud.showToast('CAMP REST', res.message, 'discovery');
      } else {
        audio.playHazard();
        hud.showToast('CANNOT REST', res.error ?? res.message, 'hazard');
      }
      syncHud();
    },
    onUseMedicine: () => {
      audio.unlock();
      const res = expedition.useMedicineKit();
      if (res.ok) {
        audio.playRestHeal();
        hud.showToast('MEDICINE USED', res.message, 'discovery');
      } else {
        audio.playHazard();
        hud.showToast('NO MEDICINE', res.message, 'hazard');
      }
      syncHud();
    },
    onToggleBathymetry: () => {
      audio.unlock();
      handleToggleBathymetry();
    },
    onSonarPulse: () => {
      audio.unlock();
      handleSonarPulse();
    },
    onExcavateMegalith: () => {
      audio.unlock();
      handleExcavateMegalith();
    },
    onWaitMonth: () => {
      audio.unlock();
      handleWaitMonth();
    },
  });

  expeditionEndModal = new ExpeditionEndModal(hudHost, {
    onNewExpedition: () => {
      audio.unlock();
      expeditionEndModal.close();
      void loadEpisodeFresh(
        activeEpisodeId,
        currentWorldMode,
        currentSeed,
        campaign.getState().difficulty,
        false,
      );
    },
    onEpisodeMenu: () => {
      audio.unlock();
      openTitleMenu();
    },
    onClose: () => {
      syncHud();
    },
  });

  packModal = new PackModal(hudHost, {
    getState: () => {
      const tid = world.getTerrain(
        Math.floor(world.normalizeX(expedition.state.x)),
        Math.max(0, Math.min(world.height - 1, Math.floor(expedition.state.y))),
      );
      const isWaterTile =
        tid === TerrainId.DEEP_WATER ||
        tid === TerrainId.MEDIUM_WATER ||
        tid === TerrainId.SHALLOW_WATER;
      return {
        inventory: expedition.inventory.getState(),
        burdenedWithCanoe: expedition.isBurdenedWithCanoe(),
        nearbyCacheHut: getNearbyCacheHut(),
        canBuildCacheHut: !isWaterTile && expedition.state.mode === 'land',
      };
    },
    onEquip: (itemId) => {
      expedition.inventory.equipItem(itemId);
      expedition.state.inventory = expedition.inventory.getState();
      syncHud();
    },
    onBuildCacheHut: () => {
      const res = buildOrFindCacheHut(world, expedition.state.x, expedition.state.y);
      if (res.ok) {
        audio.playOutpostBuilt('MISSION');
        renderer.refreshStructures();
        syncHud();
      }
      return { ok: res.ok, error: res.error };
    },
    onStashItem: (itemId) => {
      const hut = getNearbyCacheHut();
      if (!hut) return { ok: false, error: 'No Cache Hut nearby.' };
      const ok = stashItemInCacheHut(hut, itemId, expedition.inventory);
      if (ok) {
        expedition.state.inventory = expedition.inventory.getState();
        renderer.refreshStructures();
        syncHud();
        return { ok: true };
      }
      return { ok: false, error: 'Item not found.' };
    },
    onRetrieveItem: (itemId) => {
      const hut = getNearbyCacheHut();
      if (!hut) return { ok: false, error: 'No Cache Hut nearby.' };
      const ok = retrieveItemFromCacheHut(hut, itemId, expedition.inventory);
      if (ok) {
        expedition.state.inventory = expedition.inventory.getState();
        renderer.refreshStructures();
        syncHud();
        return { ok: true };
      }
      return { ok: false, error: 'Item not found in Cache Hut.' };
    },
    onClose: () => {
      restorePauseAfterModal();
      syncHud();
    },
  });

  portModal = new PortModal(hudHost, {
    getState: () => {
      const hub = getNearbyLivingstoneHub();
      const isEp3 = activeEpisodeId === 'before-the-ice';
      const saveKey = saveKeyForEpisode(activeEpisodeId);
      return {
        hub,
        inventory: expedition.inventory.getState(),
        clock: clock.getState(),
        shopCatalog: isEp3 ? BEFORE_ICE_SHOP_CATALOG : LIVINGSTONE_SHOP_CATALOG,
        routes: hub ? getFastTravelRoutes(world, hub.id) : [],
        hasSave: hasPubQuest(undefined, saveKey),
        savedAtIso: getPubSaveTimestamp(undefined, saveKey),
        status: livingstoneStatus,
        isBeforeIce: isEp3,
        beforeIceStatus: isEp3 ? beforeIceStatus : null,
        megalithSites: isEp3 ? world.data.megalithSites : undefined,
        rumorGraph: isEp3 ? rumorGraph : undefined,
      };
    },
    onWaitMonth: handleWaitMonth,
    onSetCourse: (x, y, label) => {
      expedition.setWaypoint(x, y);
      audio.playCompassTick();
      hud.showToast('COURSE SET', `Steering toward ${label} (${x}, ${y}).`, 'discovery');
      syncHud();
    },
    onBuyCatalogItem: (item) => {
      if (activeEpisodeId === 'before-the-ice') {
        const catalogItem = BEFORE_ICE_SHOP_CATALOG.find((c) => c.id === item.id);
        if (
          catalogItem &&
          beforeIceStatus &&
          beforeIceStatus.credibility < catalogItem.minCredibility
        ) {
          audio.playHazard();
          return {
            ok: false,
            error: `Requires Credibility ${catalogItem.minCredibility}%.`,
          };
        }
      }
      if (!expedition.inventory.spendGold(item.value)) {
        audio.playHazard();
        return { ok: false, error: `Requires ${item.value}g.` };
      }
      const id = `${item.id}-${Date.now()}-${Math.floor(Math.random() * 999)}`;
      expedition.inventory.addItem({ ...item, id, tags: [...item.tags] });
      expedition.state.inventory = expedition.inventory.getState();
      if (activeEpisodeId === 'before-the-ice') {
        syncBeforeIceStatus();
        if (item.tags.includes('bathymetry')) {
          audio.playSonarPing();
          hud.showToast(
            'BATHYMETRY UNLOCKED',
            'Press G to toggle the −120 m Glacial Bathymetry Lens!',
            'discovery',
          );
          maybeShowTip('ep3_bathymetry_lens');
        }
      }
      audio.playTrade();
      syncHud();
      return { ok: true };
    },
    onSubmitEvidence: (presentFinal) => {
      if (activeEpisodeId !== 'before-the-ice' || !beforeIceStatus) {
        return { ok: false, message: 'World Congress is only active in Episode III.' };
      }
      const hub = getNearbyLivingstoneHub();
      const res = submitEvidenceAtCongress(
        expedition.inventory,
        beforeIceStatus,
        Boolean(hub && hub.id === 'port-london'),
        presentFinal,
      );
      expedition.state.inventory = expedition.inventory.getState();
      if (res.victory) {
        journal.addEntry({
          dateLabel: clock.getDateLabel(),
          category: 'discovery',
          title: `EPISODE III VICTORY — ${beforeIceStatus.rankTitle.toUpperCase()}`,
          detail: res.message,
        });
        openBeforeIceEnd('victory', `WORLD CONGRESS: ${beforeIceStatus.rankTitle.toUpperCase()}`, res.message);
      } else if (res.ok && res.specimensArchived > 0) {
        audio.playTrade();
      } else if (!res.ok) {
        audio.playHazard();
      }
      syncHud();
      return { ok: res.ok, message: res.message, victory: res.victory };
    },
    onAuctionSpecimens: () => {
      if (activeEpisodeId !== 'before-the-ice' || !beforeIceStatus) {
        return { ok: false, message: 'Private auction is only active in Episode III.' };
      }
      const res = auctionSpecimensAtPort(expedition.inventory, beforeIceStatus);
      expedition.state.inventory = expedition.inventory.getState();
      if (res.ok) {
        audio.playTrade();
        syncHud();
      } else {
        audio.playHazard();
      }
      return { ok: res.ok, message: res.message };
    },
    onRepairHull: () => {
      if (activeEpisodeId !== 'before-the-ice' || !beforeIceStatus) {
        return { ok: false, message: 'Drydock repairs are only active in Episode III.' };
      }
      const hub = getNearbyLivingstoneHub();
      const res = repairHullAtPort(beforeIceStatus, expedition.inventory, hub?.id);
      expedition.state.inventory = expedition.inventory.getState();
      if (res.ok) {
        audio.playTrade();
        syncHud();
      } else {
        audio.playHazard();
      }
      return { ok: res.ok, message: res.message };
    },
    onCharterBase: () => {
      if (activeEpisodeId !== 'before-the-ice' || !beforeIceStatus) {
        return { ok: false, message: 'Forward bases are only active in Episode III.' };
      }
      const hub = getNearbyLivingstoneHub();
      const res = charterForwardBase(
        beforeIceStatus,
        expedition.inventory,
        hub?.id,
        hub?.label ?? 'Forward Base',
      );
      expedition.state.inventory = expedition.inventory.getState();
      if (res.ok) {
        audio.playSaveChime();
        syncHud();
      } else {
        audio.playHazard();
      }
      return { ok: res.ok, message: res.message };
    },
    onToggleRig: (rigId) => {
      if (activeEpisodeId !== 'before-the-ice' || !beforeIceStatus) {
        return { ok: false, message: 'Ship rigs are only active in Episode III.' };
      }
      const hub = getNearbyLivingstoneHub();
      const res = buyOrToggleShipRig(beforeIceStatus, expedition.inventory, rigId, hub?.id);
      expedition.state.inventory = expedition.inventory.getState();
      expedition.setAllowPolarWaters(hasEquippedRig(beforeIceStatus, 'reinforced_ice_bow'));
      if (res.ok) {
        audio.playTrade();
        syncHud();
      } else {
        audio.playHazard();
      }
      return { ok: res.ok, message: res.message };
    },
    onToggleSpecialist: (specId) => {
      if (activeEpisodeId !== 'before-the-ice' || !beforeIceStatus) {
        return { ok: false, message: 'Specialist crew are only active in Episode III.' };
      }
      const hub = getNearbyLivingstoneHub();
      const res = hireOrDismissSpecialist(beforeIceStatus, expedition.inventory, specId, hub?.id);
      expedition.state.inventory = expedition.inventory.getState();
      if (res.ok) {
        audio.playTrade();
        syncHud();
      } else {
        audio.playHazard();
      }
      return { ok: res.ok, message: res.message };
    },
    onBuyProvisions: () => {
      const hub = getNearbyLivingstoneHub();
      const mult =
        activeEpisodeId === 'before-the-ice'
          ? getPortCostMultiplier(beforeIceStatus, hub?.id)
          : 1;
      const cost = Math.max(1, Math.round(25 * mult));
      if (!expedition.inventory.spendGold(cost)) {
        audio.playHazard();
        return { ok: false, error: `Provisions cost ${cost}g.` };
      }
      expedition.inventory.addFood(10);
      expedition.state.inventory = expedition.inventory.getState();
      audio.playTrade();
      syncHud();
      return { ok: true };
    },
    onHireBearers: () => {
      if (!expedition.inventory.spendGold(20)) {
        audio.playHazard();
        return { ok: false, error: 'Hiring 2 bearers costs 20g.' };
      }
      expedition.inventory.setBearers(expedition.inventory.raw.bearers + 2);
      expedition.state.inventory = expedition.inventory.getState();
      audio.playTrade();
      syncHud();
      return { ok: true };
    },
    onSellHandItem: () => {
      const held = expedition.inventory.getEquippedItem();
      if (!held) {
        return { accepted: false, headline: 'Empty Hand', detail: 'Hold an item in your Pack first.' };
      }
      const res = evaluatePortSale(held, expedition.inventory);
      expedition.state.inventory = expedition.inventory.getState();
      if (res.accepted) {
        audio.playTrade();
        if (res.victoryRelicTurnedIn && livingstoneStatus) {
          livingstoneStatus.relicTurnedIn = true;
          livingstoneStatus.victory = true;
          journal.addEntry({
            dateLabel: clock.getDateLabel(),
            category: 'discovery',
            title: 'EPISODE II VICTORY — ROYAL RELIC DELIVERED',
            detail: res.detail,
          });
          portModal.close();
          openLivingstoneEnd('victory', 'ROYAL GEOGRAPHICAL SOCIETY MEDAL', res.detail);
        }
      } else {
        audio.playHazard();
      }
      syncHud();
      return res;
    },
    onRestAtInn: () => {
      const res = expedition.restAtCamp('port');
      if (res.ok) {
        audio.playRestHeal();
        syncHud();
        return { ok: true, message: res.message };
      }
      audio.playHazard();
      return { ok: false, error: res.error ?? res.message };
    },
    onBookPassage: (route) => {
      const hub = getNearbyLivingstoneHub();
      const mult =
        activeEpisodeId === 'before-the-ice'
          ? getPortCostMultiplier(beforeIceStatus, hub?.id)
          : 1;
      const effectiveRoute =
        mult < 1 ? { ...route, fareGold: Math.round(route.fareGold * mult) } : route;
      const res = executeFastTravel(world, expedition.state, expedition.inventory, clock, effectiveRoute);
      if (!res.ok) {
        audio.playHazard();
        return { ok: false, error: res.error };
      }
      audio.playSteamWhistle();
      expedition.syncClockCursor();
      expedition.markCurrentHubVisited();
      renderer.refreshStructures();
      renderer.setParty(expedition.state);
      if (clock.getState().year > activeDef.endYear) {
        portModal.close();
        if (activeEpisodeId === 'before-the-ice') {
          openBeforeIceEnd(
            'out_of_time',
            'OUT OF TIME — 1939',
            'Global tensions close the sea lanes and shutter the World Congress before your dossier is presented.',
          );
        } else {
          openLivingstoneEnd(
            'out_of_time',
            'OUT OF TIME — 1895',
            'The Royal Geographical Society deadline has passed while traveling between stations.',
          );
        }
        return { ok: true };
      }
      if (colonialPort) {
        const destHub = world.getStructure(route.toStructureId);
        if (destHub) {
          colonialPort = new EuropeWaterfrontController(
            activeEpisodeId === 'before-the-ice' ? 'london' : 'zanzibar',
            destHub.label,
          );
          colonialPort.resetAtBuilding('pub');
        }
      }
      journal.addEntry({
        dateLabel: clock.getDateLabel(),
        category: 'diary',
        title: `Passage to ${route.toLabel}`,
        detail: `Traveled ${route.distanceTiles} tiles in ${route.travelWeeks} wk(s).`,
        x: Math.floor(expedition.state.x),
        y: Math.floor(expedition.state.y),
      });
      syncHud();
      return { ok: true };
    },
    onSave: () => {
      const snap = createSaveSnapshot({
        world,
        worldMode: currentWorldMode,
        seed: currentSeed,
        episodeId: activeEpisodeId,
        ...buildMetaSaveFields(),
        clock,
        expedition,
        campaign,
        journal,
        ...buildLivingstoneSaveExtras(),
      });
      const ok = savePubQuest(snap, undefined, saveKeyForEpisode(activeEpisodeId));
      if (ok) {
        refreshCachedPubSave(activeEpisodeId);
        audio.playSaveChime();
      }
      syncHud();
      return ok
        ? { ok: true, savedAtIso: snap.savedAtIso }
        : { ok: false, error: 'Browser storage unavailable.' };
    },
    onRestore: async () => {
      const snap = loadPubQuest(undefined, saveKeyForEpisode(activeEpisodeId));
      if (!snap) return { ok: false, error: 'No saved expedition found.' };
      return await applyImportedSnapshot(snap, activeEpisodeId);
    },
    onExport: () => {
      const snap = createSaveSnapshot({
        world,
        worldMode: currentWorldMode,
        seed: currentSeed,
        episodeId: activeEpisodeId,
        ...buildMetaSaveFields(),
        clock,
        expedition,
        campaign,
        journal,
        ...buildLivingstoneSaveExtras(),
      });
      audio.playSaveChime();
      return serializeSaveJson(snap);
    },
    onImport: async (jsonText) => {
      const parsed = parseSaveJson(jsonText);
      if (!parsed.ok) return { ok: false, error: parsed.error };
      return await applyImportedSnapshot(parsed.snapshot, activeEpisodeId);
    },
    onClose: () => {
      restorePauseAfterModal();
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
    expedition.syncClockCursor();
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
    maybeShowTip('first_overworld');
    syncHud();
    return { ok: true };
  };

  const restAtColonialHarborInn = (): void => {
    if (!colonialPort) return;
    const res = expedition.restAtCamp('port');
    if (res.ok) {
      audio.playRestHeal();
      hud.showToast('HARBOR INN', res.message, 'discovery');
    } else {
      audio.playHazard();
      hud.showToast('HARBOR INN', res.error ?? res.message, 'hazard');
    }
    colonialPort.resetAtBuilding('home');
    syncHud();
  };

  waterfrontBar = new WaterfrontBar(hudHost, {
    onWalkToBuilding: (id) => {
      audio.unlock();
      if (isAnyModalOpen()) return;
      exitObserverDemo();
      getActiveWaterfront().moveToBuilding(id);
    },
    onEnterBuilding: (id) => enterWaterfrontBuilding(id),
    onSetSail: () => {
      if (isAnyModalOpen()) return;
      exitObserverDemo();
      if (isModernEpisode(activeEpisodeId)) {
        audio.playSteamWhistle();
        waterfrontBar.close();
        setSceneMode('overworld');
        restorePauseAfterModal();
        maybeShowTip(
          activeEpisodeId === 'before-the-ice' ? 'ep3_sonar_pulse' : 'ep2_pack_and_bearings',
        );
        syncHud();
        return;
      }
      departEuropeToSea();
    },
  });

  const syncVillageBar = (session = expedition.getActiveEncounter()): void => {
    if (!activeVillage || !session) return;
    activeVillage.syncFromEncounter();
    const st = session.getState();
    const settlement = world.data.settlements.find((x) => x.id === st.settlementId);
    villageBar.update(st, activeVillage.state, expedition.inventory.getState(), {
      canExcavateRelic:
        activeEpisodeId === 'livingstone' &&
        st.cultureCode === CultureId.INCA_CAPITAL &&
        Boolean(livingstoneStatus && !livingstoneStatus.relicRecovered),
      pendingNegotiation: isModernEpisode(activeEpisodeId) ? pendingNegotiation : null,
      localGoods:
        isModernEpisode(activeEpisodeId) && settlement
          ? getVillageLocalGoods(settlement, VILLAGE_LOCAL_GOODS_CATALOG)
          : undefined,
    });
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
      if (hit.blockedByPolicy) {
        hud.showToast(
          'PEACEFUL EXPEDITION',
          'You may only strike in self-defense if villagers turn hostile.',
          'hazard',
        );
      } else if (!hit.hit) {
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
    onOfferHandItem: () => {
      audio.unlock();
      const s = expedition.getActiveEncounter();
      if (!s || !activeVillage) return;
      const held = expedition.inventory.getEquippedItem();
      if (!held) {
        hud.showToast('EMPTY HAND', 'Open your Pack (I) to hold a gift or trade item.', 'hazard');
        return;
      }
      const st = s.getState();
      const settlement = world.data.settlements.find((x) => x.id === st.settlementId);
      if (!settlement) return;
      const prop = proposeItemOffer(settlement, held, expedition.inventory, rumorGraph, world);
      if (prop.accepted && prop.negotiation) {
        pendingNegotiation = prop.negotiation;
        audio.playUiClick();
      } else {
        pendingNegotiation = null;
        audio.playHazard();
        hud.showToast(
          prop.refusal?.headline ?? 'OFFER DECLINED',
          prop.refusal?.detail ?? 'The chief declines this item.',
          'hazard',
        );
      }
      syncVillageBar(s);
      syncHud();
    },
    onAcceptNegotiation: () => {
      audio.unlock();
      const s = expedition.getActiveEncounter();
      if (!s || !activeVillage || !pendingNegotiation) return;
      const neg = pendingNegotiation;
      pendingNegotiation = null;
      const settlement = world.data.settlements.find((x) => x.id === neg.settlementId);
      if (!settlement) return;
      const res = acceptItemOffer(settlement, neg, expedition.inventory, rumorGraph, world);
      expedition.state.inventory = expedition.inventory.getState();
      if (res.accepted) {
        s.syncFromSettlement();
        const synced = s.getState();
        activeVillage.state.alarm = synced.alarm;
        activeVillage.state.mood = synced.mood;
        audio.playTrade();
        activeVillage.triggerGiftVisual();
        if (res.clueUnlocked) {
          journal.addEntry({
            dateLabel: clock.getDateLabel(),
            category: 'rumor',
            title: `Clue: ${res.clueUnlocked.targetLabel}`,
            detail: res.clueUnlocked.clueText,
            x: res.clueUnlocked.targetX,
            y: res.clueUnlocked.targetY,
          });
        }
      } else {
        audio.playHazard();
      }
      hud.showToast(res.headline, res.detail, res.accepted ? 'discovery' : 'hazard');
      syncVillageBar(s);
      syncHud();
    },
    onDeclineNegotiation: () => {
      audio.unlock();
      audio.playUiClick();
      pendingNegotiation = null;
      hud.showToast('OFFER DECLINED', 'You return the item to your hand.', 'discovery');
      syncVillageBar();
      syncHud();
    },
    onBuyLocalGood: (goodId) => {
      audio.unlock();
      const s = expedition.getActiveEncounter();
      if (!s || !activeVillage) return;
      const st = s.getState();
      if (st.alarm >= 3) {
        audio.playHazard();
        hud.showToast(
          'VILLAGE ALARMED',
          'Calm the village with a gift or Amaze before requesting help.',
          'hazard',
        );
        return;
      }
      const settlement = world.data.settlements.find((x) => x.id === st.settlementId);
      if (!settlement) return;
      const res = buyVillageLocalGood(
        settlement,
        goodId,
        expedition.inventory,
        VILLAGE_LOCAL_GOODS_CATALOG,
      );
      if (res.ok && res.item) {
        expedition.state.inventory = expedition.inventory.getState();
        audio.playTrade();
        hud.showToast('ACQUIRED', `Bought ${res.item.name}. Open Pack (I) to inspect or hold it.`, 'discovery');
      } else {
        audio.playHazard();
        hud.showToast('PURCHASE FAILED', res.error ?? 'Could not purchase item.', 'hazard');
      }
      syncVillageBar(s);
      syncHud();
    },
    onBuyVillageFood: () => {
      audio.unlock();
      const s = expedition.getActiveEncounter();
      if (!isModernEpisode(activeEpisodeId) || !s || !activeVillage || activeVillage.state.inCombat) return;
      if (s.getState().alarm >= 3) {
        audio.playHazard();
        hud.showToast(
          'VILLAGE ALARMED',
          'Calm the village with a gift or Amaze before requesting help.',
          'hazard',
        );
        return;
      }
      if (expedition.inventory.raw.gold < 20) {
        audio.playHazard();
        hud.showToast('INSUFFICIENT FUNDS', 'Need 20g to buy 8 weeks of provisions.', 'hazard');
        return;
      }
      expedition.inventory.spendGold(20);
      expedition.inventory.addFood(8);
      expedition.state.inventory = expedition.inventory.getState();
      audio.playTrade();
      worldCallouts.spawn(expedition.state.x, 1.5, expedition.state.y, '+8 wks Food', 'cred');
      hud.showToast('PROVISIONS BOUGHT', '+8 weeks of food for 20g.', 'discovery');
      syncVillageBar();
      syncHud();
    },
    onRestAtVillage: () => {
      audio.unlock();
      const s = expedition.getActiveEncounter();
      if (s && s.getState().alarm >= 3) {
        audio.playHazard();
        hud.showToast(
          'VILLAGE ALARMED',
          'Calm the village with a gift or Amaze before requesting help.',
          'hazard',
        );
        return;
      }
      const res = expedition.restAtCamp('village');
      if (res.ok) {
        audio.playRestHeal();
        hud.showToast('VILLAGE REST', res.message, 'discovery');
      } else {
        audio.playHazard();
        hud.showToast('CANNOT REST', res.error ?? res.message, 'hazard');
      }
      syncVillageBar();
      syncHud();
    },
    onAskClue: () => {
      audio.unlock();
      const s = expedition.getActiveEncounter();
      if (!s || !activeVillage) return;
      const st = s.getState();
      if (st.alarm >= 3) {
        audio.playHazard();
        hud.showToast(
          'VILLAGE ALARMED',
          'Calm the village with a gift or Amaze before requesting help.',
          'hazard',
        );
        return;
      }
      const node = querySettlementRumor(rumorGraph, st.settlementId, world);
      if (node) {
        audio.playDiscovery('village');
        journal.addEntry({
          dateLabel: clock.getDateLabel(),
          category: 'rumor',
          title: `Clue: ${node.targetLabel}`,
          detail: node.clueText,
          x: node.targetX,
          y: node.targetY,
        });
        hud.showToast(`CLUE TIER ${node.tier}`, node.clueText, 'discovery');
      } else {
        hud.showToast('NO NEW CLUES', 'The elders know nothing beyond what is already in your diary.', 'discovery');
      }
      syncVillageBar(s);
      syncHud();
    },
    onExcavateRelic: () => {
      audio.unlock();
      const s = expedition.getActiveEncounter();
      if (!s || !activeVillage || !livingstoneStatus || livingstoneStatus.relicRecovered) return;
      expedition.inventory.addItem({ ...ROYAL_TOMB_RELIC, tags: [...ROYAL_TOMB_RELIC.tags] });
      expedition.inventory.equipItem(ROYAL_TOMB_RELIC.id);
      expedition.state.inventory = expedition.inventory.getState();
      livingstoneStatus.relicRecovered = true;
      livingstoneStatus.tombDiscovered = true;
      audio.playRelicFound();
      activeVillage.triggerAmazeVisual();
      journal.addEntry({
        dateLabel: clock.getDateLabel(),
        category: 'discovery',
        title: `Recovered: ${ROYAL_TOMB_RELIC.name}`,
        detail: 'Return to any coastal Port or Society Station and turn in the relic to complete Episode II!',
        x: Math.floor(expedition.state.x),
        y: Math.floor(expedition.state.y),
      });
      hud.showToast(
        'ROYAL RELIC RECOVERED!',
        `Carry the ${ROYAL_TOMB_RELIC.name} back to any Society Port!`,
        'discovery',
      );
      syncVillageBar(s);
      syncHud();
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
      expedition.syncClockCursor();
      audio.playCourtFanfare(verdict.promoted, verdict.jailedMonths > 0);
      maybeRecordColumbusAudience(verdict);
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
        episodeId: activeEpisodeId,
        ...buildMetaSaveFields(),
        clock,
        expedition,
        campaign,
        journal,
        ...buildLivingstoneSaveExtras(),
      });
      const saved = savePubQuest(snap);
      if (saved) {
        refreshCachedPubSave('columbus');
        audio.playSaveChime();
        hud.showToast('QUEST SAVED', 'Your maps and ledgers are safely recorded at the Pub.', 'discovery');
        syncHud();
        return { ok: true, savedAtIso: snap.savedAtIso };
      }
      audio.playHazard();
      return { ok: false, error: 'Browser storage unavailable — use Export Save (.json).' };
    },
    onRestorePub: async () => {
      audio.unlock();
      const snap = loadPubQuest();
      if (!snap) {
        audio.playHazard();
        return { ok: false, error: 'No saved quest found in the Pub.' };
      }
      const res = await applyImportedSnapshot(snap, 'columbus');
      if (res.ok) {
        hud.showToast('QUEST RESTORED', `Resumed from ${snap.savedAtIso.slice(0, 10)}.`, 'discovery');
      } else {
        hud.showToast('RESTORE FAILED', res.error ?? 'Could not restore save.', 'hazard');
      }
      return res;
    },
    onExportSave: () => {
      audio.unlock();
      const snap = createSaveSnapshot({
        world,
        worldMode: currentWorldMode,
        seed: currentSeed,
        episodeId: activeEpisodeId,
        ...buildMetaSaveFields(),
        clock,
        expedition,
        campaign,
        journal,
        ...buildLivingstoneSaveExtras(),
      });
      audio.playSaveChime();
      return serializeSaveJson(snap);
    },
    onImportSave: async (jsonText: string) => {
      audio.unlock();
      const parsed = parseSaveJson(jsonText);
      if (!parsed.ok) {
        audio.playHazard();
        return { ok: false, error: parsed.error };
      }
      const res = await applyImportedSnapshot(parsed.snapshot, 'columbus');
      if (res.ok) {
        hud.showToast('SAVE IMPORTED', 'Expedition loaded successfully.', 'discovery');
      } else {
        hud.showToast('IMPORT FAILED', res.error ?? 'Could not apply save.', 'hazard');
      }
      return res;
    },
    onSetSail: departEuropeToSea,
    onDiscoverAll: () => {
      audio.unlock();
      runCheatUsed = true;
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
      if (next) runDemoUsed = true;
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

  const startFreshAfterLoss = (): void => {
    campaign.applyLostExpeditionPenalty(clock);
    expedition.startNewVoyage();
    campaign.arriveInEurope(expedition.state, world);
    expedition.restoreExpeditionState({ ...expedition.state });
    renderer.refreshStructures();
    renderer.setParty(expedition.state);
    pauseForModal();
    europeModal.open('outfit');
    syncHud();
  };

  returnModal = new ReturnModal(hudHost, {
    onSetSailAgain: () => {
      audio.unlock();
      const saved = loadPubQuest();
      if (expedition.state.alive === false && saved) {
        if (loadingEpisode) {
          hud.showToast('PLEASE WAIT', 'Another expedition load is already in progress.', 'hazard');
          return false;
        }
        void applyImportedSnapshot(saved, 'columbus').then((res) => {
          if (res.ok) {
            clock.advanceMonths(12);
            expedition.syncClockCursor();
            hud.showToast('RESTORED FROM PUB', 'A year has passed since your last Pub record.', 'hazard');
            if (!campaign.getState().inEurope) {
              wasPausedBeforeModal = false;
              if (clock.getState().paused) clock.togglePause();
            }
            syncHud();
          } else {
            hud.showToast('RESTORE FAILED', res.error ?? 'Starting a fresh voyage instead.', 'hazard');
            startFreshAfterLoss();
          }
        });
        return;
      }
      if (!expedition.state.alive) {
        startFreshAfterLoss();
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
    if (sceneMode === 'overworld') {
      worldCallouts.spawn(
        expedition.state.x,
        1.7,
        expedition.state.y,
        `✦ ${ev.payload.title}`,
        'discovery',
      );
    }
    let curioSuffix = '';
    if (canRecordMeta()) {
      const patch =
        ev.payload.kind === 'village'
          ? { villagesVisitedDelta: 1 }
          : ev.payload.kind === 'landmark' || ev.payload.kind === 'mine'
            ? { landmarksFoundDelta: 1 }
            : null;
      if (patch) {
        const mRes = recordMilestone(metaArchive, patch);
        metaArchive = mRes.state;
        if (mRes.newCurios.length > 0) {
          curioSuffix = ` · ★ Curio: ${mRes.newCurios.map((c) => `${c.icon} ${c.name}`).join(', ')}`;
        }
      }
    }
    hud.showToast(ev.payload.title, `${ev.payload.detail}${pts}${curioSuffix}`, 'discovery');
    syncHud();
  });

  events.on('hazard', (ev) => {
    audio.playHazard();
    renderer.triggerHazardPulse();
    if (sceneMode === 'overworld') {
      worldCallouts.spawn(expedition.state.x, 1.7, expedition.state.y, '⚠ HAZARD', 'hazard');
    }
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
    if (ev.overloaded && sceneMode === 'overworld' && !isAnyModalOpen() && !expedition.isDemoMode()) {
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
      openEncounterModal(ev.settlementId, expedition.isDemoMode());
    }
  });

  events.on('hubEntered', (ev) => {
    if (
      isModernEpisode(activeEpisodeId) &&
      !isAnyModalOpen() &&
      sceneMode === 'overworld' &&
      !expedition.isDemoMode()
    ) {
      const hub = world.getStructure(ev.structureId);
      if (hub) {
        enterColonialPort(hub);
      }
    }
  });

  events.on('encounterOutcome', (ev) => {
    let curioSuffix = '';
    if (ev.kind === 'empire') {
      audio.playDiscovery('new_world');
      if (canRecordMeta()) {
        const mRes = recordMilestone(metaArchive, { empireClaimed: true });
        metaArchive = mRes.state;
        if (mRes.newCurios.length > 0) {
          curioSuffix = ` · ★ Curio: ${mRes.newCurios.map((c) => `${c.icon} ${c.name}`).join(', ')}`;
        }
      }
    }
    hud.showToast(ev.headline, `${ev.detail}${curioSuffix}`, ev.kind === 'combat' ? 'hazard' : 'discovery');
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
    expedition.syncClockCursor();
    audio.playCourtFanfare(verdict.promoted, verdict.jailedMonths > 0);
    maybeRecordColumbusAudience(verdict);
    if (expedition.isDemoMode() && !campaign.getState().endgameReached) {
      lastEuropeBuilding = 'palace';
      setSceneMode('europe');
      waterfront.resetAtBuilding('palace');
      waterfrontBar.open(waterfront.state);
      waterfront.moveToBuilding('ship');
      observerEuropeTimer = 3.2;
      hud.showToast('OBSERVER · COURT AUDIENCE', verdict.headline, 'discovery');
      syncHud();
      return;
    }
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
    expedition.setDemoMode(false);
    observerVillagePhase = null;
    observerVillageTimer = 0;
    observerEuropeTimer = 0;
    audio.playHazard();
    renderer.triggerHazardPulse();
    if (activeEpisodeId === 'before-the-ice') {
      const isTimeout = clock.getState().year > activeDef.endYear;
      openBeforeIceEnd(
        isTimeout ? 'out_of_time' : 'lost',
        isTimeout ? 'OUT OF TIME — 1939' : 'EXPEDITION LOST',
        isTimeout
          ? 'Global tensions close the sea lanes and shutter the World Congress before your dossier is presented.'
          : 'Exhausted by harsh field conditions, your expedition falls short of London Quay.',
      );
      return;
    }
    if (activeEpisodeId === 'livingstone') {
      const isTimeout = clock.getState().year > activeDef.endYear;
      openLivingstoneEnd(
        isTimeout ? 'out_of_time' : 'lost',
        isTimeout ? 'OUT OF TIME — 1895' : 'EXPEDITION LOST',
        isTimeout
          ? 'The Royal Geographical Society deadline has passed and search parties have returned empty-handed.'
          : 'Exhausted by fever and the harsh interior, your explorer falls far from port.',
      );
      return;
    }
    // Recoverable Columbus voyage loss: do NOT latch runOutcomeRecorded so the 1540 outcome still records.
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
    maybePayAnnualGrant();
    syncHud();
  });

  input = new InputController(canvasHost, {
    onFirstGesture: () => {
      audio.unlock();
    },
    onPace: (pace) => {
      if (titleScreen.isOpen() || expeditionEndModal.isOpen()) return;
      expedition.setPace(pace);
      syncHud();
    },
    onTogglePause: () => {
      if (titleScreen.isOpen() || expeditionEndModal.isOpen() || isAnyModalOpen()) return;
      clock.togglePause();
      syncHud();
    },
    shouldInterceptSpace: () => sceneMode === 'village' && activeVillage !== null && !isAnyModalOpen(),
    onStrike: () => {
      if (sceneMode !== 'village' || !activeVillage || isAnyModalOpen()) return;
      audio.unlock();
      const hit = activeVillage.playerStrike();
      if (hit.blockedByPolicy) {
        hud.showToast(
          'PEACEFUL EXPEDITION',
          'You may only strike in self-defense if villagers turn hostile.',
          'hazard',
        );
      } else if (!hit.hit) {
        hud.showToast('OUT OF RANGE', 'Move closer to a warrior to strike.', 'hazard');
      }
      syncVillageBar();
      syncHud();
    },
    onSpeed: (speed) => {
      if (titleScreen.isOpen() || expeditionEndModal.isOpen()) return;
      clock.setSpeed(speed);
      syncHud();
    },
    onToggleMap: () => {
      if (titleScreen.isOpen() || expeditionEndModal.isOpen()) return;
      toggleMap();
    },
    onToggleFog: () => {
      if (titleScreen.isOpen() || expeditionEndModal.isOpen()) return;
      toggleFog();
    },
    onToggleDiary: () => {
      if (titleScreen.isOpen() || expeditionEndModal.isOpen()) return;
      hud.toggleDiary();
    },
    onTransfer: () => {
      if (titleScreen.isOpen() || expeditionEndModal.isOpen()) return;
      audio.unlock();
      openTransferModal();
    },
    onBoardShip: () => {
      if (titleScreen.isOpen() || expeditionEndModal.isOpen()) return;
      audio.unlock();
      if (activeEpisodeId === 'livingstone') {
        handleTakeBearings();
        return;
      }
      if (activeEpisodeId === 'before-the-ice') {
        if (expedition.canBoardNearbyShip()) {
          tryBoardShip();
        } else {
          handleTakeBearings();
        }
        return;
      }
      tryBoardShip();
    },
    onEnterVillage: () => {
      if (titleScreen.isOpen() || expeditionEndModal.isOpen()) return;
      audio.unlock();
      openEncounterModal();
    },
    onAskBearers: () => {
      if (titleScreen.isOpen() || expeditionEndModal.isOpen()) return;
      audio.unlock();
      askBearers();
    },
    onOpenEurope: () => {
      if (titleScreen.isOpen() || expeditionEndModal.isOpen()) return;
      audio.unlock();
      openEuropeModal();
    },
    onOpenPack: () => {
      if (titleScreen.isOpen() || expeditionEndModal.isOpen()) return;
      audio.unlock();
      openPackModal();
    },
    onToggleBathymetry: () => {
      if (titleScreen.isOpen() || expeditionEndModal.isOpen()) return;
      audio.unlock();
      handleToggleBathymetry();
    },
    onSonarPulse: () => {
      if (titleScreen.isOpen() || expeditionEndModal.isOpen()) return;
      audio.unlock();
      handleSonarPulse();
    },
    onExcavateMegalith: () => {
      if (titleScreen.isOpen() || expeditionEndModal.isOpen()) return;
      audio.unlock();
      handleExcavateMegalith();
    },
    onEscape: () => {
      if (titleScreen.isOpen()) {
        return;
      }
      if (fieldPullBar.isOpen()) {
        handleExtractFieldPull();
      } else if (packModal.isOpen()) {
        packModal.close();
        restorePauseAfterModal();
        syncHud();
      } else if (portModal.isOpen()) {
        portModal.close();
        restorePauseAfterModal();
        syncHud();
      } else if (europeModal.isOpen()) {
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
        exitObserverDemo();
        const pt = renderer.pickInteriorPoint(clientX, clientY);
        if (pt) activeVillage.setTarget(pt.x, pt.z);
        return;
      }
      if (sceneMode === 'europe') {
        exitObserverDemo();
        const pt = renderer.pickInteriorPoint(clientX, clientY);
        if (pt) getActiveWaterfront().setTarget(pt.x, pt.z);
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
    hasPubSave: (epId) => hasPubQuest(undefined, saveKeyForEpisode(epId)),
    getPubSavedAt: (epId) => getPubSaveTimestamp(undefined, saveKeyForEpisode(epId)),
    getMetaArchive: () => metaArchive,
    onSelectCharter: (id) => {
      metaArchive = setSelectedCharter(metaArchive, id);
    },
    onStart: async (opts) => {
      audio.unlock();
      await loadEpisodeFresh(
        opts.episodeId,
        opts.worldMode,
        opts.seed,
        opts.difficulty,
        opts.demoMode,
        opts.charterId,
      );
    },
    onContinuePub: async (epId) => {
      audio.unlock();
      const snap = loadPubQuest(undefined, saveKeyForEpisode(epId));
      if (!snap) {
        audio.playHazard();
        return { ok: false, error: 'No saved quest found for this episode.' };
      }
      const res = await applyImportedSnapshot(snap, epId);
      if (!res.ok) {
        audio.playHazard();
        return res;
      }
      titleScreen.close();
      hud.setVisible(true);
      if ((isModernEpisode(epId) || !campaign.getState().inEurope) && clock.getState().paused) {
        clock.togglePause();
      }
      hud.showToast('QUEST RESTORED', `Resumed from ${snap.savedAtIso.slice(0, 10)}.`, 'discovery');
      syncHud();
      return { ok: true };
    },
    onImportSave: async (jsonText: string, epId) => {
      audio.unlock();
      const parsed = parseSaveJson(jsonText);
      if (!parsed.ok) {
        audio.playHazard();
        return { ok: false, error: parsed.error };
      }
      const res = await applyImportedSnapshot(parsed.snapshot, epId);
      if (!res.ok) {
        audio.playHazard();
        return res;
      }
      titleScreen.close();
      hud.setVisible(true);
      if ((isModernEpisode(epId) || !campaign.getState().inEurope) && clock.getState().paused) {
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

  // Throttled 3D overworld hover tooltips for POIs
  let lastTooltipCheckMs = 0;
  const onCanvasPointerMove = (e: PointerEvent): void => {
    if (
      sceneMode !== 'overworld' ||
      isAnyModalOpen() ||
      titleScreen.isOpen() ||
      expeditionEndModal.isOpen()
    ) {
      mapTooltip.hide();
      return;
    }
    const now = performance.now();
    if (now - lastTooltipCheckMs < 40) return;
    lastTooltipCheckMs = now;

    const tile = renderer.pickWorldTile(e.clientX, e.clientY);
    if (!tile) {
      mapTooltip.hide();
      return;
    }

    let best: { dist: number; title: string; sub: string; kind: MapTooltipKind } | null = null;
    const consider = (
      tx: number,
      ty: number,
      title: string,
      sub: string,
      kind: MapTooltipKind,
      maxDist = 1.8,
    ): void => {
      const d = world.distanceTiles(tile.x, tile.y, tx, ty);
      if (d <= maxDist && (!best || d < best.dist)) {
        best = { dist: d, title, sub, kind };
      }
    };
    const isVisibleAt = (x: number, y: number, alwaysShow = false): boolean =>
      alwaysShow || !fogEnabled || world.getFog(Math.floor(x), Math.floor(y)) >= FogLevel.RUMORED;

    for (const st of world.data.structures) {
      if (st.kind === 'PORT' || st.kind === 'TICKET_OFFICE') {
        consider(st.x, st.y, st.label, 'Port Hub · Press P to Dock', 'port', 2.0);
      } else if (isVisibleAt(st.x, st.y)) {
        consider(st.x, st.y, st.label, st.kind, 'structure', 1.6);
      }
    }
    for (const m of world.data.megalithSites ?? []) {
      if (isVisibleAt(m.x, m.y, m.discovered || m.decoded)) {
        consider(
          m.x,
          m.y,
          m.name,
          m.decoded ? 'Decoded Megalith' : 'Megalithic Site · Press X to Survey',
          'megalith',
          2.0,
        );
      }
    }
    for (const fs of world.data.fieldSites ?? []) {
      if (!fs.collected && isVisibleAt(fs.x, fs.y, fs.discovered)) {
        consider(
          fs.x,
          fs.y,
          fs.label,
          activeEpisodeId === 'before-the-ice'
            ? 'Field Anomaly · Press X to Survey'
            : 'Field Site · Collect Site',
          'field',
          1.8,
        );
      }
    }
    for (const mine of world.data.goldMines) {
      if (isVisibleAt(mine.x, mine.y, mine.discovered)) {
        if (activeEpisodeId === 'before-the-ice') {
          consider(
            mine.x,
            mine.y,
            mine.worked ? 'Worked Ancient Quarry' : 'Ancient Quarry',
            mine.worked ? 'Already surveyed' : 'Press X to Survey',
            'quarry',
            1.8,
          );
        } else {
          consider(mine.x, mine.y, 'Gold Mine', 'Chart discovery', 'quarry', 1.8);
        }
      }
    }
    for (const stl of world.data.settlements) {
      if (stl.discovered || !fogEnabled) {
        consider(stl.x, stl.y, stl.name ?? 'Village', 'Settlement · Press E to Enter', 'village', 1.8);
      }
    }

    if (best) {
      const hit = best as { title: string; sub: string; kind: MapTooltipKind };
      mapTooltip.show(e.clientX, e.clientY, hit.title, hit.sub, hit.kind);
    } else {
      mapTooltip.hide();
    }
  };
  const onCanvasPointerLeave = (): void => mapTooltip.hide();
  canvasHost.addEventListener('pointermove', onCanvasPointerMove);
  canvasHost.addEventListener('pointerleave', onCanvasPointerLeave);

  // Initial HUD hidden behind Title & Main Menu Screen over live 3D Seville Waterfront
  hud.setVisible(false);
  syncHud();
  titleScreen.open();
  syncMusicMode();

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
        const shouldAdvanceClock =
          !fieldPullBar.isOpen() &&
          (cmd.dx !== 0 || cmd.dy !== 0 || expedition.isActivelyMoving());
        if (shouldAdvanceClock) {
          clock.advance(dt);
        }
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

      // Advance Episode III active Sonar / Survey pulses, echoes & bearing whisper
      if (sonarCooldown > 0) {
        sonarCooldown = Math.max(0, sonarCooldown - dt);
      }
      if (sonarBearingHint) {
        sonarBearingHint.ttl -= dt;
        if (sonarBearingHint.ttl <= 0) sonarBearingHint = null;
      }
      if (sonarPulses.length > 0 || sonarEchoes.length > 0) {
        const triggered = stepSonarPulses(
          sonarPulses,
          sonarEchoes,
          world,
          dt,
          Boolean(beforeIceStatus?.bathymetryActive),
          beforeIceStatus,
        );
        for (const echo of triggered) {
          if (activeEpisodeId === 'before-the-ice') {
            audio.playSonarEcho(echo.kind, echo.strength);
            if (echo.kind === 'megalith') {
              worldCallouts.spawn(echo.x, 1.5, echo.y, '✦ MEGALITH ECHO', 'discovery');
            } else if (echo.kind === 'masonry') {
              worldCallouts.spawn(echo.x, 1.3, echo.y, '✦ ANOMALY', 'echo');
            }
          } else {
            audio.playCompassTick();
            if (echo.kind === 'settlement') {
              worldCallouts.spawn(echo.x, 1.4, echo.y, '✦ VILLAGE SIGN', 'echo');
            } else {
              worldCallouts.spawn(
                echo.x,
                1.5,
                echo.y,
                `✦ ${echo.label.toUpperCase()}`,
                'discovery',
              );
            }
          }
        }
      }
      // Auto-extract/close Field Pull strip if party sails/marches away from the site
      if (fieldPullBar.isOpen() && fieldPullTarget) {
        const tc = getFieldPullCoords(fieldPullTarget);
        const distToTarget = world.distanceTiles(
          expedition.state.x,
          expedition.state.y,
          tc.x,
          tc.y,
        );
        if (distToTarget > 3.5) {
          handleExtractFieldPull();
        }
      }

      syncVillageVisibility();
      renderer.setParty(expedition.state);
      renderer.syncSonarOverlay(sonarPulses, sonarEchoes, sonarBearingHint);
      renderer.render(dt);

      // Contextual overworld field tips (deduplicated per run, off on Master by default)
      if (!modalOpen && !expedition.isDemoMode()) {
        const curMode = expedition.state.mode;
        if (activeEpisodeId === 'columbus' && lastExpeditionMode === 'ship' && curMode === 'land') {
          maybeShowTip('ep1_anchor_ship');
        }
        lastExpeditionMode = curMode;

        const foodWks = expedition.inventory.raw.foodWeeks;
        if (foodWks > 0 && foodWks <= 12) {
          maybeShowTip('low_food');
        }
        if (
          activeEpisodeId === 'columbus' &&
          !campaign.getState().inEurope &&
          (expedition.inventory.raw.gold >= 600 || world.getDiscoveredCounts().villages >= 5)
        ) {
          maybeShowTip('ep1_return_home');
        }
      }
      worldCallouts.update(dt, !modalOpen, (wx, wy, wz) =>
        renderer.projectWorldToScreen(wx, wy, wz),
      );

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
      worldCallouts.update(0, false, (wx, wy, wz) => renderer.projectWorldToScreen(wx, wy, wz));
      interiorElapsed += dt;
      if (!modalOpen) {
        if (expedition.isDemoMode()) {
          if (cmd.dx !== 0 || cmd.dy !== 0) {
            expedition.setDemoMode(false);
            observerVillagePhase = null;
            observerVillageTimer = 0;
            hud.showToast('MANUAL CONTROL', 'Observer demo ended — helm is yours.', 'discovery');
          } else {
            observerVillageTimer += dt;
            if (activeVillage.state.inCombat) {
              activeVillage.leave(true);
            } else if (observerVillagePhase === 'approach') {
              if (activeVillage.state.playerTargetX === null) {
                activeVillage.setTarget(0, 2.0);
              }
              if (activeVillage.state.nearChief || observerVillageTimer >= 2.8) {
                observerVillagePhase = 'interact';
                observerVillageTimer = 0;
                const session = expedition.getActiveEncounter();
                if (session) {
                  if (isModernEpisode(activeEpisodeId)) {
                    const node = querySettlementRumor(
                      rumorGraph,
                      activeVillage.state.settlementId,
                      world,
                    );
                    if (node) {
                      journal.addEntry({
                        dateLabel: clock.getDateLabel(),
                        category: 'rumor',
                        title: `Rumor: ${node.targetLabel}`,
                        detail: node.clueText,
                        x: node.targetX,
                        y: node.targetY,
                      });
                      audio.playDiscovery('village');
                      hud.showToast('OBSERVER · RUMOR LEARNED', node.targetLabel, 'discovery');
                    }
                  } else if (expedition.inventory.raw.goods >= 10) {
                    const giftRes = session.offerGifts();
                    if (giftRes.ok) {
                      activeVillage.triggerGiftVisual();
                      audio.playTrade();
                    }
                  } else {
                    const tradeRes = session.openTrade();
                    if (!tradeRes.ok) {
                      session.amazeNatives();
                      activeVillage.triggerAmazeVisual();
                    }
                  }
                  activeVillage.syncFromEncounter();
                  syncVillageBar();
                }
              }
            } else if (observerVillagePhase === 'interact') {
              if (observerVillageTimer >= 1.4) {
                observerVillagePhase = 'exit';
                observerVillageTimer = 0;
                activeVillage.setTarget(0, activeVillage.state.halfDepth);
              }
            } else if (observerVillagePhase === 'exit') {
              if (observerVillageTimer >= 4.0) {
                activeVillage.leave(false);
              }
            }
          }
        }
        const prevX = activeVillage.state.playerX;
        const prevZ = activeVillage.state.playerZ;
        activeVillage.step(dt, cmd.dx, cmd.dy);
        const moved = Math.hypot(
          activeVillage.state.playerX - prevX,
          activeVillage.state.playerZ - prevZ,
        );
        interiorStepDist += moved;
        if (interiorStepDist >= 1.55) {
          interiorStepDist -= 1.55;
          audio.playMoveStep('land');
        }
      }
      if (activeVillage.state.exited) {
        closeVillageScene(activeVillage.state.retreated);
      } else {
        if (sceneMode === 'village' && activeVillage) {
          renderer.updateVillageScene(activeVillage.state, activeEpisodeId, interiorElapsed);
          renderer.render(dt);
        }
        lastVillageHudPush += dt;
        if (lastVillageHudPush >= 0.1) {
          lastVillageHudPush = 0;
          syncVillageBar();
        }
      }
    } else if (sceneMode === 'europe') {
      interiorElapsed += dt;
      const wf = getActiveWaterfront();
      if (!modalOpen) {
        const isObserverEurope = expedition.isDemoMode() && activeEpisodeId === 'columbus';
        if (isObserverEurope) {
          if (cmd.dx !== 0 || cmd.dy !== 0) {
            expedition.setDemoMode(false);
            observerEuropeTimer = 0;
            hud.showToast('MANUAL CONTROL', 'Observer demo ended — helm is yours.', 'discovery');
          } else {
            observerEuropeTimer -= dt;
          }
        }
        const prevX = wf.state.playerX;
        const prevZ = wf.state.playerZ;
        wf.step(dt, cmd.dx, cmd.dy);
        const moved = Math.hypot(wf.state.playerX - prevX, wf.state.playerZ - prevZ);
        interiorStepDist += moved;
        if (interiorStepDist >= 1.55) {
          interiorStepDist -= 1.55;
          audio.playMoveStep('land');
        }
        const entered = wf.state.enteredBuilding;
        if (isObserverEurope && expedition.isDemoMode()) {
          if (entered === 'ship' || observerEuropeTimer <= 0) {
            if (campaign.getState().endgameReached) {
              expedition.setDemoMode(false);
              observerEuropeTimer = 0;
              openEuropeModal('palace');
            } else {
              const draftInv = expedition.inventory.getState();
              if (draftInv.ships < 1) {
                campaign.executeOutfitterTrade('ships', 'buy', draftInv, 1);
              }
              if (draftInv.men < 20) {
                campaign.executeOutfitterTrade('men', 'buy', draftInv, 20 - draftInv.men);
              }
              if (draftInv.foodWeeks < 20) {
                const bundles = Math.ceil((20 - draftInv.foodWeeks) / 10);
                campaign.executeOutfitterTrade('foodWeeks', 'buy', draftInv, bundles);
              }
              expedition.restoreExpeditionState({
                ...expedition.state,
                inventory: draftInv,
              });
              const sailRes = departEuropeToSea();
              if (!sailRes.ok) {
                expedition.setDemoMode(false);
                observerEuropeTimer = 0;
                openEuropeModal('palace');
              }
            }
          }
        } else if (entered) {
          enterWaterfrontBuilding(entered);
        }
      }
      if (sceneMode === 'europe') {
        renderer.updateWaterfrontScene(wf.state, interiorElapsed, !titleScreen.isOpen() && !modalOpen);
        waterfrontBar.update(wf.state);
      }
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
    expeditionEndModal.dispose();
    portModal.dispose();
    packModal.dispose();
    window.removeEventListener('keydown', onPortDoorwayKeyDown);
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
