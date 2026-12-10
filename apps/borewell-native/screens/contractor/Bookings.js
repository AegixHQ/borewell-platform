/**
 * Requests this contractor has sent to rig owners. Ported from
 * apps/web-app/src/pages/contractor/Bookings.jsx.
 */
import { useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { RESOURCE_NETWORK_URL, listBookings, releaseBooking } from "../../services/platform";
import { BOOKING_STATUS_LABELS, bookingTone, formatRelative, shortId } from "../../theme";
import { useAction, useLoad, useRefresh, useToast } from "../../lib/hooks";
import { useNav } from "../../lib/nav";
import { useSession } from "../../lib/session";
import { PageHeader } from "../../components/AppShell";
import {
  Badge, Body, Button, Card, Confirm, EmptyState, Icon, LoadError, Pills, Row, Screen, SkeletonList, Tile, Toast, focusRing,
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
  { value: "all", label: "All" },
  { value: "pending", label: "Pending" },
  { value: "accepted", label: "Accepted" },
  { value: "rejected", label: "Declined" },
  { value: "completed", label: "Finished" },
];

export default function Bookings() {
  const { session } = useSession();
  const { navigate } = useNav();
  const [filter, setFilter] = useState("all");
  const [toast, setToast] = useToast();
  const [releasing, setReleasing] = useState(null);
  const action = useAction();
  const bookings = useLoad(() => listBookings(RESOURCE_NETWORK_URL, session.token), [session.token], { pollMs: 30000 });

  const all = bookings.data || [];
  const list = all.filter((b) => filter === "all" || b.status === filter);
  const counts = Object.fromEntries(
    FILTERS.map((f) => [f.value, f.value === "all" ? all.length : all.filter((b) => b.status === f.value).length])
  );

  // Frees the rig once the work is done, so it can be booked by someone else.
  async function release(booking) {
    await action.run(async () => {
      await releaseBooking(RESOURCE_NETWORK_URL, session.token, booking.booking_id);
      setReleasing(null);
      setToast("Rig released - it is available again");
      await bookings.reload();
    });
  }

  const refresh = useRefresh(bookings);

  return (
    <Screen {...refresh}>
      <PageHeader
        title="Rig bookings"
        subtitle={counts.accepted
          ? `${counts.accepted} ${counts.accepted === 1 ? "rig is" : "rigs are"} with you - release each one once its work is done.`
          : "Requests you've sent to rig owners."}
      />
      <LoadError load={bookings} />

      <Pills
        accessibilityLabel="Filter bookings by status"
        value={filter}
        onChange={setFilter}
        options={FILTERS.map((f) => ({ ...f, count: counts[f.value] }))}
      />

      {bookings.loading && !bookings.data && <SkeletonList count={2} label="Loading bookings" />}

      {bookings.data && list.length === 0 && (
        <Card>
          <EmptyState
            title={filter === "all" ? "No requests yet" : "No requests here"}
            icon="truck"
            action={
              filter === "all"
                ? <Button title="Find rigs" variant="light" size="sm" onPress={() => navigate("contractor.rigs")} />
                : <Button title="Show all requests" variant="light" size="sm" onPress={() => setFilter("all")} />
            }
          >
            Find a rig near a job site and send the owner a booking request - it shows up here with its status.
          </EmptyState>
        </Card>
      )}

      {list.map((b) => (
        // The card itself isn't pressable: an accepted booking carries its own
        // release button, and a button inside a button is ambiguous to tap
        // and invalid on the web. The summary row opens the job instead.
        <Card key={b.booking_id}>
          <Pressable
            disabled={!b.job_id}
            onPress={() => navigate("contractor.job", { jobId: b.job_id })}
            accessibilityRole={b.job_id ? "button" : undefined}
            accessibilityLabel={`${b.job_id ? shortId(b.job_id) : "No job attached"}, ${BOOKING_STATUS_LABELS[b.status]}`}
            accessibilityHint={b.job_id ? "Opens the job" : undefined}
            style={({ pressed, focused }) => [
              { opacity: pressed ? 0.7 : 1, borderRadius: 14 },
              focusRing(focused),
            ]}
          >
          <Row gap={12} align="flex-start">
            <Tile><Icon name="truck" /></Tile>
            <View style={{ flex: 1, gap: 2 }}>
              <Body weight="700" style={{ fontVariant: ["tabular-nums"] }}>
                {b.job_id ? shortId(b.job_id) : "No job attached"}
              </Body>
              <Body size={13} muted numberOfLines={2}>
                Rig {b.resource_id.slice(0, 8)}{b.message ? ` · “${b.message}”` : ""}
              </Body>
            </View>
            <View style={{ alignItems: "flex-end", gap: 4 }}>
              <Badge tone={bookingTone(b.status)}>{BOOKING_STATUS_LABELS[b.status]}</Badge>
              <Body size={11} muted>{formatRelative(b.responded_at || b.created_at)}</Body>
            </View>
          </Row>
          </Pressable>
          {b.job_location && (
            <Button
              title="Navigate to job site"
              variant="light"
              size="sm"
              onPress={() => openJobDirections(b.job_location)}
            />
          )}
          {b.status === "accepted" && (
            <Button
              title="Done with this rig - release it"
              variant="light"
              size="sm"
              onPress={() => { action.setError(null); setReleasing(b); }}
            />
          )}
        </Card>
      ))}
      <Confirm
        visible={!!releasing}
        title="Release this rig?"
        body="The rig goes back to the owner's available list and can be booked by others. Do this once the drilling is finished and the rig has left the site."
        confirmLabel="Release rig"
        busy={action.busy}
        error={action.error}
        onConfirm={() => release(releasing)}
        onClose={() => setReleasing(null)}
      />
      <Toast message={toast} />
    </Screen>
  );
}
