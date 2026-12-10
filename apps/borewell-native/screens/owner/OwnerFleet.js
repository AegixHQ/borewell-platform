/**
 * The rig owner's fleet: list equipment, set where it is based, keep its
 * status current. Ported from OwnerFleet/ResourceDialog in
 * apps/web-app/src/pages/owner/OwnerPages.jsx.
 *
 * Only listings that are *available* AND have a location are returned by
 * POST /v1/resources/match, so that is called out on every card rather
 * than left for someone to discover.
 */
import { useState } from "react";
import { View } from "react-native";
import {
  RESOURCE_NETWORK_URL, createResource, listMyResources, updateResource,
} from "../../services/platform";
import {
  PILOT_CENTER, RESOURCE_STATUS_LABELS, RESOURCE_TYPES, colors, formatCoords,
  formatInr, resourceStatusTone,
} from "../../theme";
import { useAction, useLoad, useRefresh, useToast } from "../../lib/hooks";
import { chain, useFieldRefs } from "../../lib/form";
import { useSession } from "../../lib/session";
import { PageHeader } from "../../components/AppShell";
import SiteMap from "../../components/SiteMap";
import LocationControls from "../../components/LocationControls";
import {
  Alert, Badge, Body, Button, Card, Divider, EmptyState, Field, Icon, Input, LoadError,
  Pills, Row, Screen, Sheet, SkeletonList, Tile, Toast,
} from "../../components/ui";

const BLANK_RESOURCE = {
  resource_type: "rig", name: "", vehicle_type: "", hourly_rate: "", notes: "", status: "available",
};

export default function OwnerFleet() {
  const { session } = useSession();
  const [editing, setEditing] = useState(null);
  const [toast, setToast] = useToast();
  const resources = useLoad(() => listMyResources(RESOURCE_NETWORK_URL, session.token), [session.token], { pollMs: 30000 });

  const list = resources.data || [];
  const searchable = list.filter((r) => r.status === "available" && r.lat !== null && r.lat !== undefined);
  const refresh = useRefresh(resources);

  return (
    <Screen {...refresh}>
      <PageHeader
        title="Your fleet"
        subtitle={list.length
          ? `${searchable.length} of ${list.length} visible in contractor searches`
          : "Only listings that are available and located show up in a search."}
      />

      <LoadError load={resources} />

      <Button title="List equipment" trailing onPress={() => setEditing({ ...BLANK_RESOURCE })} />

      {resources.loading && !resources.data && <SkeletonList count={2} label="Loading your fleet" />}

      {resources.data && list.length === 0 && (
        <Card>
          <EmptyState title="Nothing listed yet" icon="truck">
            Add a rig, a piece of equipment or a crew. Set its location so contractors nearby can find it.
          </EmptyState>
        </Card>
      )}

      {list.map((r) => (
        <Card key={r.resource_id}>
          <Row gap={12} align="flex-start">
            <Tile><Icon name="truck" size={22} /></Tile>
            <View style={{ flex: 1, gap: 2 }}>
              <Body size={16} weight="700" numberOfLines={1}>{r.name}</Body>
              <Body size={13} muted>
                {RESOURCE_TYPES.find((t) => t.value === r.resource_type)?.label}
                {r.vehicle_type ? ` · ${r.vehicle_type}` : ""}
              </Body>
            </View>
            <Badge tone={resourceStatusTone(r.status)}>{RESOURCE_STATUS_LABELS[r.status]}</Badge>
          </Row>

          {!!r.notes && <Body size={14} muted numberOfLines={2}>{r.notes}</Body>}

          <Divider />

          <Row>
            <Body size={18} weight="700" style={{ fontVariant: ["tabular-nums"] }}>{r.hourly_rate ? formatInr(r.hourly_rate) : "—"}</Body>
            <Body size={13} muted> /hr</Body>
            <View style={{ flex: 1 }} />
            <Button title="Edit" accessibilityLabel={`Edit ${r.name}`} variant="light" size="sm" onPress={() => setEditing(r)} />
          </Row>

          <Row gap={6}>
            <Icon name="pin" size={15} color={colors.muted} />
            {r.lat === null || r.lat === undefined ? (
              <Body size={13} weight="600" style={{ color: colors.red }}>No location - not searchable. Edit to set one.</Body>
            ) : (
              <Body size={13} muted style={{ fontVariant: ["tabular-nums"] }}>{formatCoords(r.lat, r.lng)}</Body>
            )}
          </Row>
        </Card>
      ))}

      {editing && (
        <ResourceSheet
          resource={editing}
          token={session.token}
          onClose={() => setEditing(null)}
          onSaved={async (label) => { setEditing(null); setToast(label); await resources.reload(); }}
        />
      )}
      <Toast message={toast} />
    </Screen>
  );
}

function ResourceSheet({ resource, token, onClose, onSaved }) {
  const isNew = !resource.resource_id;
  const action = useAction();
  const [form, setForm] = useState({
    resource_type: resource.resource_type || "rig",
    name: resource.name || "",
    vehicle_type: resource.vehicle_type || "",
    hourly_rate: resource.hourly_rate ? String(resource.hourly_rate) : "",
    notes: resource.notes || "",
    status: resource.status || "available",
  });
  const [point, setPoint] = useState(
    resource.lat !== null && resource.lat !== undefined ? { lat: resource.lat, lng: resource.lng } : PILOT_CENTER
  );
  const [selectedAddress, setSelectedAddress] = useState(null);
  const [mapKey, setMapKey] = useState(0);

  const refs = useFieldRefs(3); // name, vehicle, hourly rate (notes is multiline: Enter stays a newline)
  const [showErrors, setShowErrors] = useState(false);
  const errors = {
    name: form.name.trim() ? null : "Give the listing a name contractors will recognise.",
    hourly_rate: form.hourly_rate === "" || (Number.isFinite(Number(form.hourly_rate)) && Number(form.hourly_rate) > 0)
      ? null
      : "Enter the rate as a number, or leave it blank.",
  };

  async function save() {
    setShowErrors(true);
    if (errors.name || errors.hourly_rate) return;
    await action.run(async () => {
      const payload = {
        resource_type: form.resource_type,
        name: form.name,
        notes: form.notes || undefined,
        lat: point.lat,
        lng: point.lng,
        hourly_rate: form.hourly_rate ? Number(form.hourly_rate) : undefined,
        vehicle_type: form.vehicle_type || undefined,
      };
      if (isNew) {
        await createResource(RESOURCE_NETWORK_URL, token, payload);
        await onSaved("Listing added");
      } else {
        await updateResource(RESOURCE_NETWORK_URL, token, resource.resource_id, { ...payload, status: form.status });
        await onSaved("Listing updated");
      }
    });
  }

  return (
    <Sheet
      visible
      title={isNew ? "List equipment" : "Edit listing"}
      onClose={onClose}
      actions={
        <Row gap={10}>
          <Button title="Cancel" variant="light" style={{ flex: 1 }} disabled={action.busy} onPress={onClose} />
          <Button
            title={action.busy ? "Saving…" : isNew ? "Add listing" : "Save changes"}
            style={{ flex: 1.4 }}
            busy={action.busy}
            onPress={save}
          />
        </Row>
      }
    >
      <Field label="Type">
        <Pills
          accessibilityLabel="Listing type"
          value={form.resource_type}
          onChange={(value) => setForm({ ...form, resource_type: value })}
          options={RESOURCE_TYPES}
        />
      </Field>
      <Field label="Name" hint="What a contractor will see" error={showErrors ? errors.name : undefined}>
        <Input
          value={form.name}
          onChangeText={(v) => setForm({ ...form, name: v })}
          placeholder="e.g. Tata 1613 DTH rig"
          {...chain(refs, 0, save)}
        />
      </Field>
      <Field label="Vehicle / description" optional>
        <Input
          value={form.vehicle_type}
          onChangeText={(v) => setForm({ ...form, vehicle_type: v })}
          placeholder="e.g. Truck-mounted DTH 6.5”"
          {...chain(refs, 1, save)}
        />
      </Field>
      <Field label="Hourly rate (₹)" optional hint="Can be set later" error={showErrors ? errors.hourly_rate : undefined}>
        <Input
          value={form.hourly_rate}
          keyboardType="number-pad"
          onChangeText={(v) => setForm({ ...form, hourly_rate: v })}
          placeholder="2800"
          {...chain(refs, 2, save)}
        />
      </Field>
      {!isNew && (
        <Field label="Status" hint="Only 'available' is searchable">
          <Pills
            accessibilityLabel="Listing status"
            value={form.status}
            onChange={(value) => setForm({ ...form, status: value })}
            options={Object.entries(RESOURCE_STATUS_LABELS).map(([value, label]) => ({ value, label }))}
          />
        </Field>
      )}
      <Field label="Notes" optional>
        <Input value={form.notes} onChangeText={(v) => setForm({ ...form, notes: v })} placeholder="e.g. Crew of 4 included" multiline />
      </Field>

      <Field label="Where is it based?" hint="Search for an address, use your location, or drag the map pin.">
        <LocationControls
          selectedAddress={selectedAddress}
          onSelect={(next, address) => {
            setPoint(next);
            setSelectedAddress(address);
            setMapKey((key) => key + 1);
          }}
        />
        <View style={{ borderRadius: 18, overflow: "hidden" }}>
          <SiteMap
            key={mapKey}
            draggable
            onMove={(next) => { setPoint(next); setSelectedAddress(null); }}
            center={point}
            zoom={11}
            height={200}
          />
        </View>
      </Field>
      <Body size={12} muted style={{ fontVariant: ["tabular-nums"] }}>{formatCoords(point.lat, point.lng)}</Body>

      {!!action.error && <Alert>{action.error}</Alert>}
    </Sheet>
  );
}
