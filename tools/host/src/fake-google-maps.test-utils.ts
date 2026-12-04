// A recording fake of what Review's interactive Street View pane uses of the Google Maps JS API:
// the Street View service's coverage search, the panorama (its pano, point of view, position and
// listeners) and the event namespace's clearInstanceListeners. Installed as window.google before the
// panorama asks the loader for the API, so the loader answers with it and never adds the Maps script:
// a case never asks Google for anything. Every call goes into `log`, which the case writes after each
// step.
//
// It answers as the API does where the pane depends on it: a coverage search finds a panorama within the
// radius unless the place is in the sea (here: south of the equator), and setPano moves the panorama
// to the capture, a few metres north-east of the place asked for, which position_changed reports.
// A person turning the panorama or walking it is `turn` and `walk`, which fire pov_changed and
// position_changed as the API does.

type Fn = () => void;

export interface FakeGoogle {
  log: string[];
  /** A person turns the panorama to this heading. */
  turn(heading: number): void;
  /** A person walks the panorama to this place. */
  walk(lat: number, lng: number): void;
}

const round = (n: number) => Math.round(n * 1e6) / 1e6;

export function installFakeGoogle(): { google: FakeGoogle; undo: () => void } {
  const log: string[] = [];
  let panorama: FakePanorama | null = null;

  class FakePanorama {
    pov = { heading: 0, pitch: 0 };
    position: { lat: number; lng: number } | null = null;
    listeners: Record<string, Fn> = {};
    constructor(container: HTMLElement, options: Record<string, unknown>) {
      log.push(`new StreetViewPanorama in <${container.tagName.toLowerCase()} class="${container.className}"> ${JSON.stringify(options)}`);
      this.pov = { ...(options.pov as { heading: number; pitch: number }) };
      panorama = this;
    }
    addListener(name: string, fn: Fn) {
      log.push(`panorama.addListener ${name}`);
      this.listeners[name] = fn;
    }
    setPano(pano: string) {
      log.push(`panorama.setPano ${pano}`);
      const [lat, lng] = pano
        .replace(/^pano@/, '')
        .split(',')
        .map(Number);
      this.position = { lat, lng };
      queueMicrotask(() => this.listeners.position_changed?.());
    }
    setPov(pov: { heading: number; pitch: number }) {
      log.push(`panorama.setPov ${JSON.stringify(pov)}`);
      this.pov = { ...pov };
      this.listeners.pov_changed?.();
    }
    getPov() {
      return this.pov;
    }
    getPosition() {
      const p = this.position;
      return p ? { lat: () => p.lat, lng: () => p.lng } : null;
    }
  }

  const maps = {
    StreetViewService: class {
      getPanorama(request: { location: { lat: number; lng: number }; radius: number }, done: (data: unknown, status: string) => void) {
        log.push(`streetView.getPanorama ${JSON.stringify(request)}`);
        const { lat, lng } = request.location;
        // The capture, a few metres north-east of the place asked for; none in the sea.
        queueMicrotask(() =>
          lat < 0 ? done(null, 'ZERO_RESULTS') : done({ location: { pano: `pano@${round(lat + 0.00002)},${round(lng + 0.00002)}` } }, 'OK'),
        );
      }
    },
    StreetViewPanorama: FakePanorama,
    event: {
      clearInstanceListeners(target: unknown) {
        log.push(`event.clearInstanceListeners ${target === panorama ? 'the panorama' : 'something else'}`);
      },
    },
  };

  const w = window as unknown as { google?: unknown };
  const had = Object.getOwnPropertyDescriptor(w, 'google');
  w.google = { maps };
  const google: FakeGoogle = {
    log,
    turn(heading) {
      if (!panorama) throw new Error('no panorama to turn');
      log.push(`-- a person turns the panorama to ${heading}`);
      panorama.pov = { ...panorama.pov, heading };
      panorama.listeners.pov_changed?.();
    },
    walk(lat, lng) {
      if (!panorama) throw new Error('no panorama to walk');
      log.push(`-- a person walks the panorama to ${lat}, ${lng}`);
      panorama.position = { lat, lng };
      panorama.listeners.position_changed?.();
    },
  };
  return {
    google,
    undo: () => {
      if (had) Object.defineProperty(w, 'google', had);
      else delete w.google;
    },
  };
}
