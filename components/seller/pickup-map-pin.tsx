'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { LocateFixed, MapPin } from 'lucide-react';
import type { Map as LeafletMap, PointTuple } from 'leaflet';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import type { DeliveryLocation } from '@/lib/delivery/validation';
import type { RegistrationMapAddress } from '@/lib/sellers/pickup-map-area';
import type { RegistrationAddressFillMode, SuggestedPickupAddress } from '@/lib/sellers/pickup-address-suggestions';
import type { RegistrationPinPurpose } from '@/lib/sellers/registration-map-pins';
import { RegistrationAddressSuggestion } from './pickup-address-suggestion';

type LocationRequest = Promise<DeliveryLocation | undefined>;
type PinEdit = { point?: DeliveryLocation; address: RegistrationMapAddress; locationRequest?: LocationRequest; lookup: AbortController };

function readDeviceLocation(): LocationRequest {
  return new Promise<DeliveryLocation | undefined>(resolve => {
    if (!navigator.geolocation) {
      resolve(undefined);
      return;
    }
    navigator.geolocation.getCurrentPosition(({ coords }) => resolve({
      latitude: coords.latitude, longitude: coords.longitude, accuracy: Math.min(coords.accuracy, 100_000),
    }), () => resolve(undefined), { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 });
  }).catch(() => undefined);
}

export function RegistrationAddressPin({ purpose, point, getAddress, onChange, onFill }: {
  purpose: RegistrationPinPurpose;
  point?: DeliveryLocation;
  getAddress: () => RegistrationMapAddress;
  onChange: (point?: DeliveryLocation) => void;
  onFill: (suggestion: SuggestedPickupAddress, mode: RegistrationAddressFillMode) => number;
}) {
  const [edit, setEdit] = useState<PinEdit | null>(null);
  const [autoFilled, setAutoFilled] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const locationTrigger = useRef<HTMLButtonElement>(null);
  const locationTriggerId = useId();
  const name = purpose === 'pickup' ? 'Pickup' : 'Return';
  const label = `${name} map pin (optional)`;

  return <Dialog open={Boolean(edit)} onOpenChange={(open, details) => {
    if (!open) {
      edit?.lookup.abort();
      setEdit(null);
      return;
    }
    setEdit({ point, address: getAddress(), lookup: new AbortController(),
      locationRequest: details.trigger?.id === locationTriggerId ? readDeviceLocation() : undefined });
  }}>
    <section aria-label={label} className="flex flex-col rounded-xl border px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex min-w-0 items-center gap-2 font-medium">
          <MapPin aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          {point ? <output>{name} pin added</output> : <p>{label}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {!point ? <DialogTrigger id={locationTriggerId}
            render={<Button ref={locationTrigger} type="button" variant="ghost" className="min-h-11" />}>
            <LocateFixed data-icon="inline-start" aria-hidden="true" />Use my location
          </DialogTrigger> : null}
          <DialogTrigger render={<Button ref={trigger} type="button" variant={point ? 'ghost' : 'outline'} className="min-h-11" />}>
            {point ? 'Edit' : `Add ${purpose} pin`}
          </DialogTrigger>
          {point ? <Button type="button" variant="ghost" className="min-h-11 text-muted-foreground" onClick={() => {
            onChange();
            setAutoFilled(false);
            trigger.current?.focus();
          }}>Remove</Button> : null}
        </div>
      </div>
      {autoFilled ? <output className="pb-2 text-sm text-muted-foreground">
        {purpose === 'pickup' ? 'Address fields updated.' : 'Return area added. Add your street or tole and entrance details above.'}
      </output> : null}
      {point ? <RegistrationAddressSuggestion key={`${point.latitude}:${point.longitude}:${point.accuracy ?? ''}`} purpose={purpose} point={point} onFill={onFill} /> : null}
    </section>
    {edit ? <DialogContent showCloseButton={false}
      finalFocus={() => (edit.locationRequest ? locationTrigger.current : null) ?? trigger.current}
      className="flex h-dvh max-w-none flex-col gap-0 overflow-y-auto rounded-none p-0 sm:h-[min(86dvh,48rem)] sm:max-w-3xl sm:rounded-xl">
      <RegistrationMapEditor purpose={purpose} mapLabel={`${name} location map`} edit={edit} onConfirm={(next, suggestion) => {
        onChange(next);
        setAutoFilled(Boolean(suggestion && onFill(suggestion, purpose === 'pickup' ? 'replace' : 'empty')));
        setEdit(null);
      }} />
    </DialogContent> : null}
  </Dialog>;
}

const entranceZoom = 16;
// A reset keeps Leaflet from rounding a same-zoom recenter to whole pixels.
const exactView = { animate: false, reset: true };
const arrowPan = new Map<string, PointTuple>([
  ['ArrowLeft', [-24, 0]], ['ArrowRight', [24, 0]], ['ArrowUp', [0, -24]], ['ArrowDown', [0, 24]],
]);

function RegistrationMapEditor({ purpose, mapLabel, edit, onConfirm }: {
  purpose: RegistrationPinPurpose;
  mapLabel: string;
  edit: PinEdit;
  onConfirm: (point: DeliveryLocation, suggestion?: SuggestedPickupAddress) => void;
}) {
  const helpId = useId();
  const host = useRef<HTMLFieldSetElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const devicePoint = useRef(edit.point);
  const [mapReady, setMapReady] = useState(false);
  const [tiles, setTiles] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [zoomedIn, setZoomedIn] = useState(false);
  const [locationRequest, setLocationRequest] = useState(edit.locationRequest);
  const [locatedByDevice, setLocatedByDevice] = useState(false);
  const [lookingUpAddress, setLookingUpAddress] = useState(false);
  const [accuracy, setAccuracy] = useState(edit.point?.accuracy);
  const [locationError, setLocationError] = useState('');

  useEffect(() => {
    let active = true;
    let resize: ResizeObserver | undefined;
    const keys = new AbortController();
    void Promise.all([import('leaflet'), import('@/lib/sellers/pickup-map-area')]).then(([L, { registrationMapArea }]) => {
      if (!active || !host.current) return;
      const { point, address } = edit;
      const startingView = point
        ? { center: L.latLng(point.latitude, point.longitude), zoom: entranceZoom }
        : registrationMapArea(address);
      const container = host.current;
      const instance = L.map(container, { keyboard: false, scrollWheelZoom: false, maxZoom: 19, trackResize: false });
      map.current = instance;
      let resizing = false;

      // The dialog consumes arrow keys before they reach Leaflet's document listener.
      container.tabIndex = 0;
      container.addEventListener('keydown', event => {
        if (event.target !== container || event.altKey || event.ctrlKey || event.metaKey) return;
        const offset = arrowPan.get(event.key);
        if (offset) instance.panBy(offset, { animate: false });
        else if (event.key === '+' || event.key === '=') instance.zoomIn(1, { animate: false });
        else if (event.key === '-') instance.zoomOut(1, { animate: false });
        else return;
        event.preventDefault();
      }, { signal: keys.signal });

      function trackView() {
        setZoomedIn(instance.getZoom() >= 15);
        const geo = devicePoint.current;
        if (!resizing && geo && !instance.getCenter().equals([geo.latitude, geo.longitude])) {
          devicePoint.current = undefined;
          setAccuracy(undefined);
        }
      }

      instance.setView(startingView.center, startingView.zoom);
      instance.on('moveend', trackView);
      trackView();
      let tileLoaded = false;
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · <a href="https://localboundries.oknp.org/about/">LocalBoundaries</a>',
      }).on('loading', () => { tileLoaded = false; setTiles('loading'); })
        .on('tileload', () => { tileLoaded = true; setTiles('ready'); })
        .on('load', () => { if (!tileLoaded) setTiles('unavailable'); })
        .addTo(instance);
      resize = new ResizeObserver(() => {
        const size = instance.getSize();
        if (size.x === container.clientWidth && size.y === container.clientHeight) return;
        const center = instance.getCenter();
        resizing = true;
        instance.invalidateSize();
        instance.setView(center, instance.getZoom(), exactView);
        resizing = false;
      });
      resize.observe(container);
      setMapReady(true);
    }).catch(() => {
      if (!active) return;
      setTiles('unavailable');
      setLocationRequest(undefined);
    });

    return () => {
      active = false;
      keys.abort();
      resize?.disconnect();
      map.current?.remove();
      map.current = null;
    };
  }, [edit]);

  useEffect(() => {
    const instance = map.current;
    if (!mapReady || !instance || !locationRequest) return;
    let active = true;
    void locationRequest.then(point => {
      if (!active) return;
      setLocationRequest(undefined);
      if (!point) {
        setLocationError(`Your location is unavailable. Move the map to mark the ${purpose} entrance.`);
        return;
      }
      devicePoint.current = point;
      instance.setView([point.latitude, point.longitude], Math.max(instance.getZoom(), entranceZoom), exactView);
      setAccuracy(devicePoint.current?.accuracy);
      setLocatedByDevice(true);
    });
    return () => { active = false; };
  }, [locationRequest, mapReady, purpose]);

  const locating = Boolean(locationRequest);
  const canConfirm = tiles === 'ready' && zoomedIn && !locating && !lookingUpAddress;

  async function confirm() {
    const instance = map.current;
    if (!instance || !canConfirm) return;
    const center = instance.wrapLatLng(instance.getCenter());
    const gps = devicePoint.current;
    const point = gps && center.equals([gps.latitude, gps.longitude])
      ? gps
      : { latitude: center.lat, longitude: center.lng };
    if (!locatedByDevice) {
      onConfirm(point);
      return;
    }

    setLookingUpAddress(true);
    const suggestion = await import('@/lib/sellers/pickup-address-suggestions')
      .then(({ suggestPickupAddress }) => suggestPickupAddress(point))
      .catch(() => undefined);
    if (!edit.lookup.signal.aborted && map.current === instance) onConfirm(point, suggestion);
  }

  return <>
    <DialogHeader className="px-4 pt-4 pb-3 sm:px-6 sm:pt-6">
      <DialogTitle>Mark the {purpose} entrance</DialogTitle>
      <DialogDescription>Move the map to place the pin over the {purpose} entrance. The pin is stored in your private registration. Map tiles are from OpenStreetMap.</DialogDescription>
    </DialogHeader>
    <div className="flex flex-1 flex-col gap-2 px-4 sm:px-6">
      <div className="relative isolate min-h-40 flex-1 overflow-hidden rounded-lg border bg-muted">
        <fieldset ref={host} aria-label={mapLabel} aria-describedby={helpId}
          className="absolute inset-0 z-0 m-0 min-w-0 border-0 p-0 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&_.leaflet-control-zoom_a]:size-11 [&_.leaflet-control-zoom_a]:leading-11" />
        {mapReady ? <MapPin aria-hidden="true" className="pointer-events-none absolute top-1/2 left-1/2 z-10 size-9 -translate-x-1/2 -translate-y-[92%] fill-primary stroke-primary-foreground stroke-[1.5] drop-shadow-md" /> : null}
      </div>
      <p id={helpId} className="sr-only">Use arrow keys to move the map and plus or minus to zoom.</p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button type="button" variant="outline" className="min-h-11" disabled={!mapReady || locating || lookingUpAddress} onClick={() => {
          setLocationError('');
          setLocatedByDevice(false);
          setLocationRequest(readDeviceLocation());
        }}>
          <LocateFixed data-icon="inline-start" aria-hidden="true" />{locating ? 'Finding location…' : 'Use my location'}
        </Button>
        <output className="text-muted-foreground">
          {tiles === 'loading' ? 'Loading map…' : tiles === 'unavailable' ? 'Map unavailable. You can continue with your written address.'
            : !locating && !zoomedIn ? 'Zoom in to confirm the entrance.' : ''}
        </output>
      </div>
      {locationError ? <p role="alert" className="text-muted-foreground">{locationError}</p> : null}
      {accuracy !== undefined ? <output className="text-muted-foreground">
        Estimated accuracy {Math.round(accuracy)} m. {accuracy >= 50 ? 'Move the map to refine the pin.' : 'Check that the pin marks the entrance.'}
      </output> : null}
      {locatedByDevice ? <p className="text-muted-foreground">
        {purpose === 'pickup' ? 'Confirm this pin to update Province, District, and Municipality from the map.'
          : 'Confirm this pin to fill an empty return address with the detected area.'}
      </p> : null}
    </div>
    <div className="mt-3 flex shrink-0 justify-end gap-2 border-t px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6">
      <DialogClose render={<Button type="button" variant="outline" className="min-h-11" />}>Cancel</DialogClose>
      <Button type="button" className="min-h-11" disabled={!canConfirm} onClick={() => void confirm()}>
        {lookingUpAddress ? 'Finding address details…' : `Confirm ${purpose} pin`}
      </Button>
    </div>
  </>;
}
