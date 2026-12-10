/**
 * Marketplace search: every owner's available listings near a job site,
 * nearest first, and the booking request. Ported from
 * apps/web-app/src/pages/contractor/FindRigs.jsx.
 *
 * Opened without a jobId it asks which job first, because the search runs
 * around a job's coordinates (ADR-0004).
 */
import { useState } from "react";
import { Linking, View } from "react-native";
import {
  PLATFORM_SPINE_URL, RESOURCE_NETWORK_URL,
  createBookingRequest, getJob, listBookings, listMyJobs, matchResources,
} from "../../services/platform";
import {
  BOOKING_STATUS_LABELS, RESOURCE_STATUS_LABELS, RESOURCE_TYPES, STAGE_LABELS, bookingTone, colors, formatInr,
  jobTypeLabel, shortId, stageTone,
} from "../../theme";
import { useAction, useAreaName, useLoad, useRefresh, useToast } from "../../lib/hooks";
import { useNav } from "../../lib/nav";
import { useSession } from "../../lib/session";
import { PageHeader } from "../../components/AppShell";
import SiteMap from "../../components/SiteMap";
import {
  Alert, Badge, Body, Button, Card, EmptyState, Field, Icon, Input, JobTypeIcon, KeyValue,
  LoadError, Pills, Row, Screen, Sheet, SkeletonList, Tile, Toast,
} from "../../components/ui";

function typeLabel(value) {
  return RESOURCE_TYPES.find((t) => t.value === value)?.label || value;
}

function distanceLabel(km) {
  if (km === null || km === undefined) return "distance unknown";
  return km < 1 ? "under 1 km away" : `${Number(km).toFixed(1)} km away`;
}

function openDirections(origin, destination) {
  const params = new URLSearchParams({
    api: "1",
    origin: `${origin.lat},${origin.lng}`,
    destination: `${destination.lat},${destination.lng}`,
    travelmode: "driving",
  });
  Linking.openURL(`https://www.google.com/maps/dir/?${params.toString()}`).catch(() => {});
}

export default function FindRigs({ params }) {
  return params?.jobId ? <RigSearch jobId={params.jobId} /> : <JobPicker />;
}

function JobPicker() {
  const { session } = useSession();
  const { navigate } = useNav();
  const jobs = useLoad(() => listMyJobs(PLATFORM_SPINE_URL, session.token), [session.token]);
  const refresh = useRefresh(jobs);
  // A finished job doesn't need a rig; keep those out of the way.
  const open = (jobs.data || []).filter((j) => j.status !== "service_history" && j.status !== "payment");

  return (
    <Screen {...refresh}>
      <PageHeader title="Find rigs" subtitle="Pick the job you're sourcing a rig for - the search runs around its site." />
      <LoadError load={jobs} />
      {jobs.loading && !jobs.data && <SkeletonList count={3} label="Loading jobs" />}
      {jobs.data && open.length === 0 && (
        <Card>
          <EmptyState
            title="No open jobs"
            icon="search"
            action={<Button title="New walk-in job" variant="light" size="sm" onPress={() => navigate("contractor.walkin")} />}
          >
            A job has to exist before you can search for a rig near it.
          </EmptyState>
        </Card>
      )}
      {open.map((job) => (
        <Card
          key={job.job_id}
          onPress={() => navigate("contractor.rigs", { jobId: job.job_id })}
          accessibilityLabel={`${shortId(job.job_id)}, ${jobTypeLabel(job.job_type, true)}, ${STAGE_LABELS[job.status]}`}
          accessibilityHint="Searches for rigs near this site"
        >
          <JobPickRow job={job} />
        </Card>
      ))}
    </Screen>
  );
}

function JobPickRow({ job }) {
  const area = useAreaName(job.location?.lat, job.location?.lng);
  return (
    <Row gap={12}>
      <Tile><JobTypeIcon jobType={job.job_type} /></Tile>
      <View style={{ flex: 1, gap: 4 }}>
        <Body weight="700" numberOfLines={1}>
          {job.walk_in && job.customer_name ? job.customer_name : area ? area.name : "Site"} · {jobTypeLabel(job.job_type, true)}
        </Body>
        <Row gap={8}>
          <Body size={12} muted style={{ fontVariant: ["tabular-nums"] }}>{shortId(job.job_id)}</Body>
          <Badge tone={stageTone(job.status)}>{STAGE_LABELS[job.status]}</Badge>
        </Row>
      </View>
      <Icon name="chevronRight" size={18} color={colors.muted} />
    </Row>
  );
}

function RigSearch({ jobId }) {
  const { session } = useSession();
  const [toast, setToast] = useToast();
  const [type, setType] = useState("all");
  const [selected, setSelected] = useState(null);
  const [note, setNote] = useState("");
  const action = useAction();

  const job = useLoad(() => getJob(PLATFORM_SPINE_URL, session.token, jobId), [jobId]);
  const area = useAreaName(job.data?.location?.lat, job.data?.location?.lng);
  const bookings = useLoad(() => listBookings(RESOURCE_NETWORK_URL, session.token), [jobId]);

  const results = useLoad(async () => {
    if (!job.data) return null;
    return matchResources(RESOURCE_NETWORK_URL, session.token, {
      lat: job.data.location.lat,
      lng: job.data.location.lng,
      resourceType: type === "all" ? undefined : type,
      maxResults: 10,
    });
  }, [job.data?.job_id, type]);

  const refreshAll = useRefresh(job, bookings, results);
  const jobBookings = (bookings.data || []).filter((b) => b.job_id === jobId);
  function bookingFor(resourceId) {
    return jobBookings.find((b) => b.resource_id === resourceId);
  }

  async function sendRequest() {
    await action.run(
      async () => {
        await createBookingRequest(RESOURCE_NETWORK_URL, session.token, {
          resourceId: selected.resource_id,
          jobId,
          message: note || undefined,
        });
        setNote("");
        setSelected(null);
        setToast("Booking request sent to the owner");
        await Promise.all([bookings.reload(), results.reload({ quiet: true })]);
      },
      {
        onError: (err) => {
          if (err.code === "RESOURCE_ALREADY_REQUESTED") return "Another contractor already has an open request on this rig. Try the next one.";
          if (err.code === "RESOURCE_NOT_AVAILABLE") return "This rig is no longer available - refresh the search.";
          return err.message;
        },
      }
    );
  }

  if (job.loading && !job.data) return <Screen><SkeletonList count={3} label="Loading site" /></Screen>;
  if (job.error && !job.data) return <Screen><LoadError load={job} /></Screen>;

  const existing = selected ? bookingFor(selected.resource_id) : null;

  return (
    <Screen {...refreshAll}>
      <PageHeader
        eyebrow={`${shortId(jobId)} · ${jobTypeLabel(job.data.job_type, true)}`}
        title={area ? `Rigs near ${area.name}` : "Rigs near this site"}
        subtitle="Every owner's available listings, nearest first."
      />

      <Card style={{ padding: 0, overflow: "hidden" }}>
        <SiteMap
          marker={job.data.location}
          center={job.data.location}
          circle={{ ...job.data.location, radiusKm: 10 }}
          markers={results.data || []}
          zoom={10}
          height={180}
        />
        <View style={{ padding: 14, gap: 2 }}>
          <Body weight="600">{area ? `${area.name}, ${area.district}` : "Job site"}</Body>
          <Body size={12} muted>Dashed ring is 10 km from the site.</Body>
        </View>
      </Card>

      <Pills
        accessibilityLabel="Filter by type"
        value={type}
        onChange={(value) => { setType(value); setSelected(null); }}
        options={[{ value: "all", label: "All" }, ...RESOURCE_TYPES.map((r) => ({ value: r.value, label: r.label }))]}
      />

      {results.loading && !results.data && <SkeletonList count={3} label="Searching the marketplace" />}
      <LoadError load={results} />

      {results.data && results.data.length === 0 && (
        <Card>
          <EmptyState
            title="No rigs match this search"
            icon="search"
            action={type !== "all" ? <Button title="Show every type" variant="light" size="sm" onPress={() => setType("all")} /> : undefined}
          >
            Only available listings with a location set are searchable. Try removing the type filter, or check back later.
          </EmptyState>
        </Card>
      )}

      {(results.data || []).map((res, i) => {
        const booking = bookingFor(res.resource_id);
        return (
          <Card
            key={res.resource_id}
            onPress={() => { action.setError(null); setSelected(res); }}
            accessibilityLabel={`${res.name}, ${distanceLabel(res.distance_km)}, ${res.hourly_rate ? `${formatInr(res.hourly_rate)} per hour` : "rate on request"}${booking ? `, ${BOOKING_STATUS_LABELS[booking.status]}` : ""}`}
            accessibilityHint="Opens the booking request"
          >
            <Row gap={12}>
              <Tile tone="dark">
                <Body dark weight="700">{i + 1}</Body>
              </Tile>
              <View style={{ flex: 1, gap: 2 }}>
                <Body size={16} weight="700" numberOfLines={1}>{res.name}</Body>
                <Body size={13} muted numberOfLines={1}>
                  {res.vehicle_type || typeLabel(res.resource_type)} · {distanceLabel(res.distance_km)}
                </Body>
              </View>
              <View style={{ alignItems: "flex-end", gap: 4 }}>
                <Body weight="700" style={{ fontVariant: ["tabular-nums"] }}>{res.hourly_rate ? `${formatInr(res.hourly_rate)}/hr` : "On ask"}</Body>
                {booking && <Badge tone={bookingTone(booking.status)}>{BOOKING_STATUS_LABELS[booking.status]}</Badge>}
              </View>
            </Row>
          </Card>
        );
      })}

      <Body size={12} muted>
        Distance is straight-line from the job site. One open request per rig at a time - the owner accepts or declines.
      </Body>

      <Sheet
        visible={!!selected}
        title={selected?.name || ""}
        onClose={() => setSelected(null)}
        actions={
          existing ? null : (
            <Button
              title={action.busy ? "Sending…" : "Send booking request"}
              variant="saffron"
              trailing
              busy={action.busy}
              onPress={sendRequest}
            />
          )
        }
      >
        {selected && (
          <>
            <Body muted>
              {selected.vehicle_type || typeLabel(selected.resource_type)} · {distanceLabel(selected.distance_km)}
            </Body>
            <Row gap={24} style={{ flexWrap: "wrap" }}>
              <KeyValue k="Rate" v={selected.hourly_rate ? `${formatInr(selected.hourly_rate)}/hr` : "On ask"} />
              <KeyValue k="Status" v={RESOURCE_STATUS_LABELS[selected.status] || selected.status} />
            </Row>
            {Number.isFinite(selected.lat) && Number.isFinite(selected.lng) && (
              <Button
                title="Route from this rig to the job site"
                variant="light"
                onPress={() => openDirections(selected, job.data.location)}
              />
            )}
            {existing ? (
              <Alert tone="info">
                You already have a {BOOKING_STATUS_LABELS[existing.status].toLowerCase()} request on this rig.
              </Alert>
            ) : (
              <>
                <Field label="Note for the owner" optional hint="When you need it and for how long helps the owner say yes.">
                  <Input
                    value={note}
                    onChangeText={setNote}
                    multiline
                    placeholder="e.g. Need the rig on site by Monday, 2 days work"
                  />
                </Field>
                {!!action.error && <Alert>{action.error}</Alert>}
              </>
            )}
          </>
        )}
      </Sheet>

      <Toast message={toast} />
    </Screen>
  );
}
