/**
 * The rig owner's inbox: contractor booking requests to accept or decline.
 * Ported from the RequestsPanel in
 * apps/web-app/src/pages/owner/OwnerPages.jsx.
 *
 * Accepting reserves the listing; declining frees it for other contractors
 * straight away. Only one open request per listing at a time (ADR-0004).
 */
import { useState } from "react";
import { Linking, View } from "react-native";
import {
  RESOURCE_NETWORK_URL, acceptBooking, listBookings, listMyResources, rejectBooking, releaseBooking,
} from "../../services/platform";
import { BOOKING_STATUS_LABELS, bookingTone, formatInr, formatRelative, shortId } from "../../theme";
import { useAction, useLoad, useRefresh, useToast } from "../../lib/hooks";
import { useSession } from "../../lib/session";
import { PageHeader } from "../../components/AppShell";
import {
  Alert, Amount, Badge, Body, Button, Card, EmptyState, Eyebrow, Icon, Inset,
  LoadError, Pills, Row, Screen, Sheet, SkeletonList, Tile, Title, Toast,
} from "../../components/ui";

function openJobDirections(location) {
  const params = new URLSearchParams({
    api: "1",
    destination: `${location.lat},${location.lng}`,
    travelmode: "driving",
  });
  Linking.openURL(`https://www.google.com/maps/dir/?${params.toString()}`).catch(() => {});
}

const FILTERS = [
  { value: "pending", label: "Pending" },
  { value: "accepted", label: "Accepted" },
  { value: "rejected", label: "Declined" },
  { value: "completed", label: "Finished" },
  { value: "all", label: "All" },
];

export default function OwnerRequests() {
  const { session } = useSession();
  const [toast, setToast] = useToast();
  const [filter, setFilter] = useState("pending");
  const [selected, setSelected] = useState(null);
  // "decline" | "release" while the sheet is asking "are you sure?"
  const [confirming, setConfirming] = useState(null);
  const action = useAction();

  const resources = useLoad(() => listMyResources(RESOURCE_NETWORK_URL, session.token), [session.token], { pollMs: 30000 });
  const bookings = useLoad(() => listBookings(RESOURCE_NETWORK_URL, session.token), [session.token], { pollMs: 20000 });

  const all = bookings.data || [];
  const list = all.filter((b) => filter === "all" || b.status === filter);
  const pending = all.filter((b) => b.status === "pending");
  const refresh = useRefresh(bookings, resources);

  function open(booking) {
    action.setError(null);
    setConfirming(null);
    setSelected(booking.booking_id);
  }

  function close() {
    if (action.busy) return;
    setSelected(null);
    setConfirming(null);
  }

  function resourceFor(booking) {
    return (resources.data || []).find((r) => r.resource_id === booking.resource_id);
  }

  async function respond(booking, accept) {
    await action.run(
      async () => {
        if (accept) await acceptBooking(RESOURCE_NETWORK_URL, session.token, booking.booking_id);
        else await rejectBooking(RESOURCE_NETWORK_URL, session.token, booking.booking_id);
        setSelected(null);
        setConfirming(null);
        setToast(accept ? "Booking accepted - the rig is reserved" : "Request declined");
        await Promise.all([bookings.reload(), resources.reload({ quiet: true })]);
      },
      {
        onError: (err) => (err.code === "RESOURCE_NO_LONGER_AVAILABLE"
          ? "That rig isn't available any more, so this request can't be accepted."
          : err.message),
      }
    );
  }

  // The job is done and the rig is back: free it for the next request.
  async function release(booking) {
    await action.run(async () => {
      await releaseBooking(RESOURCE_NETWORK_URL, session.token, booking.booking_id);
      setSelected(null);
      setConfirming(null);
      setToast("Rig is available again");
      await Promise.all([bookings.reload(), resources.reload({ quiet: true })]);
    });
  }

  const chosen = selected ? all.find((b) => b.booking_id === selected) : null;
  const chosenResource = chosen ? resourceFor(chosen) : null;

  return (
    <Screen {...refresh}>
      <PageHeader
        title="Booking requests"
        subtitle={pending.length
          ? `${pending.length} contractor ${pending.length === 1 ? "request is" : "requests are"} waiting for an answer`
          : "No requests waiting right now"}
      />

      <LoadError load={bookings} />
      <LoadError load={resources} />

      <Card
        dark
        onPress={pending.length ? () => setFilter("pending") : undefined}
        accessibilityLabel={`${pending.length} ${pending.length === 1 ? "request" : "requests"} waiting`}
        accessibilityHint={pending.length ? "Shows the pending requests" : undefined}
      >
        <Row>
          <Eyebrow dark>Requests waiting</Eyebrow>
          <View style={{ flex: 1 }} />
          <Icon name="inbox" size={18} color="#fff" />
        </Row>
        <Amount size={34} color="#fff">{pending.length}</Amount>
        <Body size={13} muted dark>
          {pending.length ? `oldest ${formatRelative(pending[pending.length - 1].created_at)}` : "all clear"}
        </Body>
      </Card>

      <Pills
        accessibilityLabel="Filter requests by status"
        value={filter}
        onChange={setFilter}
        options={FILTERS.map((f) => ({
          ...f,
          count: f.value === "all" ? all.length : all.filter((b) => b.status === f.value).length,
        }))}
      />

      {bookings.loading && !bookings.data && <SkeletonList count={2} label="Loading requests" />}

      {bookings.data && list.length === 0 && (
        <Card>
          <EmptyState
            title={filter === "pending" ? "Nothing waiting" : "No requests here"}
            icon="inbox"
            action={filter !== "all" && all.length > 0
              ? <Button title="Show all requests" variant="light" size="sm" onPress={() => setFilter("all")} />
              : undefined}
          >
            When a contractor requests one of your listings, it appears here to accept or decline.
          </EmptyState>
        </Card>
      )}

      {list.map((b) => {
        const res = resourceFor(b);
        return (
          <Card
            key={b.booking_id}
            onPress={() => open(b)}
            accessibilityLabel={`${res ? res.name : "A listing of yours"}, contractor request ${formatRelative(b.created_at)}, ${BOOKING_STATUS_LABELS[b.status]}`}
            accessibilityHint={b.status === "pending" ? "Opens the request to accept or decline" : "Opens the request"}
          >
            <Row gap={12}>
              <Tile tone={b.status === "pending" ? "saffron" : "ground"}><Icon name="briefcase" /></Tile>
              <View style={{ flex: 1, gap: 2 }}>
                <Body weight="700" numberOfLines={1}>{res ? res.name : "A listing of yours"}</Body>
                <Body size={13} muted>Contractor request · {formatRelative(b.created_at)}</Body>
              </View>
              <Badge tone={bookingTone(b.status)}>{BOOKING_STATUS_LABELS[b.status]}</Badge>
            </Row>
          </Card>
        );
      })}

      <Sheet
        visible={!!chosen}
        title={chosenResource?.name || "Your listing"}
        onClose={close}
        actions={
          confirming === "decline" ? (
            <Row gap={10}>
              <Button title="Keep request" variant="light" style={{ flex: 1 }} disabled={action.busy} onPress={() => setConfirming(null)} />
              <Button title="Yes, decline" variant="danger" style={{ flex: 1.4 }} busy={action.busy} onPress={() => respond(chosen, false)} />
            </Row>
          ) : confirming === "release" ? (
            <Row gap={10}>
              <Button title="Not yet" variant="light" style={{ flex: 1 }} disabled={action.busy} onPress={() => setConfirming(null)} />
              <Button title="Mark available" variant="saffron" style={{ flex: 1.4 }} busy={action.busy} onPress={() => release(chosen)} />
            </Row>
          ) : chosen?.status === "pending" ? (
            <Row gap={10}>
              <Button title="Decline" variant="light" style={{ flex: 1 }} disabled={action.busy} onPress={() => { action.setError(null); setConfirming("decline"); }} />
              <Button
                title={action.busy ? "Working…" : "Accept"}
                variant="saffron"
                style={{ flex: 1.4 }}
                busy={action.busy}
                onPress={() => respond(chosen, true)}
              />
            </Row>
          ) : chosen?.status === "accepted" ? (
            <Button
              title="Job finished - mark rig available"
              variant="saffron"
              onPress={() => { action.setError(null); setConfirming("release"); }}
            />
          ) : null
        }
      >
        {chosen && (
          <>
            <Body size={13} muted>Request received {formatRelative(chosen.created_at)}</Body>
            <Inset>
              <Row gap={8}>
                <Icon name="truck" size={18} />
                <Body style={{ flex: 1 }}>
                  {chosenResource?.vehicle_type || "Listing"}
                  {chosenResource?.hourly_rate ? ` · ${formatInr(chosenResource.hourly_rate)}/hr` : ""}
                </Body>
              </Row>
              <Body size={12} muted style={{ fontVariant: ["tabular-nums"] }}>
                {chosen.job_id ? `For job ${shortId(chosen.job_id)}` : "Not linked to a job"}
              </Body>
              {chosen.job_location && (
                <Button
                  title="Navigate to the job site"
                  variant="light"
                  size="sm"
                  onPress={() => openJobDirections(chosen.job_location)}
                />
              )}
            </Inset>
            {chosen.message
              ? <Title size={19}>“{chosen.message}”</Title>
              : <Body muted>No note from the contractor.</Body>}
            {confirming === "decline" && (
              <Alert tone="info">Decline this request? The contractor is told, and your listing stays open for other requests.</Alert>
            )}
            {confirming === "release" && (
              <Alert tone="info">Only do this once the rig is back with you. It becomes searchable and bookable again straight away.</Alert>
            )}
            {!confirming && chosen.status === "pending" && (
              <Body size={13} muted>Accepting reserves this listing for the contractor until you mark it available again.</Body>
            )}
            {!!action.error && <Alert>{action.error}</Alert>}
            {chosen.status !== "pending" && (
              <View style={{ alignSelf: "flex-start" }}>
                <Badge tone={bookingTone(chosen.status)}>{BOOKING_STATUS_LABELS[chosen.status]}</Badge>
              </View>
            )}
          </>
        )}
      </Sheet>

      <Toast message={toast} />
    </Screen>
  );
}
