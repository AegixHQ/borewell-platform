/**
 * "New walk-in job" - a customer standing in front of the contractor who has
 * no account and no app. The contractor takes their name and number, pins the
 * site and picks the job type; the server opens the job under a customer id
 * that belongs to no account. From the job screen the contractor then quotes,
 * approves for the customer after they agree.
 * Same site-picking flow as customer/NewRequest.js.
 */
import { useState } from "react";
import { View } from "react-native";
import {
  PLATFORM_SPINE_URL, RESOURCE_NETWORK_URL, createWalkInJob, listServiceAreas,
} from "../../services/platform";
import { JOB_TYPES, PILOT_CENTER, formatCoords } from "../../theme";
import { useAction, useAreaName, useLoad } from "../../lib/hooks";
import { chain, useFieldRefs } from "../../lib/form";
import { useNav } from "../../lib/nav";
import { useSession } from "../../lib/session";
import { PageHeader } from "../../components/AppShell";
import SiteMap from "../../components/SiteMap";
import LocationControls from "../../components/LocationControls";
import {
  Alert, Body, Button, Card, Field, Icon, Input, JobTypeIcon, LoadError, Loading, OptionRow, Row, Screen, Tile, Title,
} from "../../components/ui";

/** Ten digits, with or without +91 / spaces / dashes - what the server accepts. */
export function normalisePhone(text) {
  return String(text || "").replace(/\+91|[\s-]/g, "");
}

export function walkInFormError({ name, phone }) {
  const errors = walkInFieldErrors({ name, phone });
  return errors.name || errors.phone || null;
}

/** The same checks per field, so each message sits under its own input. */
export function walkInFieldErrors({ name, phone }) {
  return {
    name: String(name || "").trim() ? null : "Enter the customer's name.",
    phone: /^\d{10}$/.test(normalisePhone(phone)) ? null : "Enter a 10-digit mobile number.",
  };
}

export default function WalkIn() {
  const { session } = useSession();
  const { replace } = useNav();
  const { busy, error, run } = useAction();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [pinned, setPinned] = useState(null);
  const [selectedAddress, setSelectedAddress] = useState(null);
  const [mapKey, setMapKey] = useState(0);
  const [jobType, setJobType] = useState("agricultural");
  // A field shows its error once it has been left (or on submit), not while
  // the contractor is still typing into it.
  const [touched, setTouched] = useState({ name: false, phone: false });
  const refs = useFieldRefs(2); // name, phone

  const areas = useLoad(() => listServiceAreas(RESOURCE_NETWORK_URL, session.token), [session.token]);
  const first = areas.data?.[0];
  const start = first ? { lat: first.center_lat, lng: first.center_lng } : PILOT_CENTER;
  const point = pinned || start;
  const area = useAreaName(point.lat, point.lng);

  const formError = walkInFormError({ name, phone });
  const fieldErrors = walkInFieldErrors({ name, phone });

  async function submit() {
    setTouched({ name: true, phone: true });
    if (formError) return;
    await run(async () => {
      const job = await createWalkInJob(PLATFORM_SPINE_URL, session.token, {
        customerName: name.trim(),
        customerPhone: normalisePhone(phone),
        lat: point.lat,
        lng: point.lng,
        jobType,
      });
      replace("contractor.job", { jobId: job.job_id });
    });
  }

  return (
    <Screen>
      <PageHeader
        title="New walk-in job"
        subtitle="For a customer who is with you and has no account. You can prepare and approve their quotation here."
      />

      <Card>
        <Title size={19}>Customer</Title>
        <Field label="Name" error={touched.name ? fieldErrors.name : undefined}>
          <Input
            value={name}
            onChangeText={setName}
            onBlur={() => setTouched((t) => ({ ...t, name: true }))}
            placeholder="e.g. Ramesh Kumar"
            autoCapitalize="words"
            maxLength={100}
            testID="walkin-name"
            {...chain(refs, 0, submit)}
          />
        </Field>
        <Field
          label="Mobile number"
          hint="10 digits. Kept with the job so you can reach them."
          error={touched.phone ? fieldErrors.phone : undefined}
        >
          <Input
            value={phone}
            onChangeText={setPhone}
            onBlur={() => setTouched((t) => ({ ...t, phone: !!phone || t.phone }))}
            placeholder="e.g. 98765 43210"
            keyboardType="phone-pad"
            maxLength={16}
            testID="walkin-phone"
            {...chain(refs, 1, submit)}
          />
        </Field>
      </Card>

      <LoadError load={areas} />

      <Card style={{ padding: 0, overflow: "hidden" }}>
        {areas.loading ? (
          <View style={{ height: 260, alignItems: "center", justifyContent: "center" }}>
            <Loading label="Loading the map…" />
          </View>
        ) : (
          <>
            <View style={{ padding: 16, paddingBottom: 0 }}>
            <LocationControls
              selectedAddress={selectedAddress}
              onSelect={(next, address) => {
                setPinned(next);
                setSelectedAddress(address);
                setMapKey((key) => key + 1);
              }}
            />
          </View>
          <SiteMap
            key={mapKey}
            draggable
            onMove={(next) => { setPinned(next); setSelectedAddress(null); }}
            areas={areas.data || []}
            center={point}
            zoom={11}
            height={260}
          />
          </>
        )}
        <View style={{ padding: 16, gap: 10 }}>
          <Row gap={12}>
            <Tile><Icon name="pin" /></Tile>
            <View style={{ flex: 1, gap: 2 }}>
              <Body size={16} weight="700">{area ? `${area.name}, ${area.district}` : "Outside the pilot areas"}</Body>
              <Body size={12} muted style={{ fontVariant: ["tabular-nums"] }}>{formatCoords(point.lat, point.lng)}</Body>
            </View>
          </Row>
          <Body size={13} muted>Drag the map to put the pin on the customer&apos;s site.</Body>
        </View>
      </Card>

      <Card>
        <Title size={19}>What is the borewell for?</Title>
        <View accessibilityRole="radiogroup" style={{ gap: 4 }}>
          {JOB_TYPES.map((type) => (
            <OptionRow
              key={type.value}
              title={type.long}
              hint={type.hint}
              selected={jobType === type.value}
              onPress={() => setJobType(type.value)}
              icon={<JobTypeIcon jobType={type.value} />}
            />
          ))}
        </View>
      </Card>

      {!!error && <Alert>{error}</Alert>}
      {touched.name && touched.phone && !!formError && <Alert>Fix the highlighted customer details above.</Alert>}

      <Button title={busy ? "Opening…" : "Open the job"} size="lg" trailing busy={busy} onPress={submit} />
    </Screen>
  );
}
