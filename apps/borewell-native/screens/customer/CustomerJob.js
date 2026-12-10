/**
 * One borewell, from the customer's side: the quotation, approve or ask for
 * changes, and the final result. Ported from
 * apps/web-app/src/pages/customer/CustomerJob.jsx - same call sequence,
 * same handling of the expected 404s.
 */
import { useState } from "react";
import { View } from "react-native";
import {
  PLATFORM_SPINE_URL, QUOTATION_URL, approveQuotation, getJob, getJobCompletionResult,
  getLatestQuotationForJob, rejectQuotation,
} from "../../services/platform";
import {
  STAGE_LABELS, capitalise, colors, confidenceTone, customerStepIndex, formatCoords, formatInr, jobTypeLabel,
  shortId, stageTone,
} from "../../theme";
import { useAction, useAreaName, useLoad, useRefresh, useToast } from "../../lib/hooks";
import { useNav } from "../../lib/nav";
import { useSession } from "../../lib/session";
import { PageHeader } from "../../components/AppShell";
import DepthGauge from "../../components/DepthGauge";
import SiteMap from "../../components/SiteMap";
import { CustomerSteps } from "../../components/StageViews";
import {
  Alert, Amount, Badge, Body, Button, Card, Confirm, EmptyState, Eyebrow, Icon, Inset,
  KeyValue, LoadError, ReceiptRow, Row, Screen, SkeletonBlock, SkeletonList, Title, Toast, TotalBar,
} from "../../components/ui";

export default function CustomerJob({ params }) {
  const { jobId } = params;
  const { session } = useSession();
  const { goBack } = useNav();
  const [toast, setToast] = useToast();
  const [confirm, setConfirm] = useState(null);
  const action = useAction();

  const job = useLoad(() => getJob(PLATFORM_SPINE_URL, session.token, jobId), [jobId], { pollMs: 20000 });
  const quote = useLoad(
    () => getLatestQuotationForJob(QUOTATION_URL, session.token, jobId).catch((err) => {
      // 404 until the contractor generates one - an expected state, not an error.
      if (err.code === "QUOTATION_NOT_FOUND" || err.status === 404) return null;
      throw err;
    }),
    [jobId],
    { pollMs: 15000 }
  );
  const completion = useLoad(
    () => getJobCompletionResult(PLATFORM_SPINE_URL, session.token, jobId).catch((err) => {
      if (err.status === 404) return null;
      throw err;
    }),
    [jobId]
  );

  const area = useAreaName(job.data?.location?.lat, job.data?.location?.lng);
  const refresh = useRefresh(job, quote, completion);
  const q = quote.data;

  async function handleApprove() {
    await action.run(async () => {
      await approveQuotation(QUOTATION_URL, session.token, q.quotation_id);
      setConfirm(null);
      setToast("Quotation approved");
      await Promise.all([quote.reload(), job.reload()]);
    });
  }

  async function handleReject() {
    await action.run(async () => {
      await rejectQuotation(QUOTATION_URL, session.token, q.quotation_id);
      setConfirm(null);
      setToast("Change request sent to your contractor");
      await quote.reload();
    });
  }

  if (job.loading && !job.data) return <JobSkeleton />;
  if (job.error && !job.data) {
    return (
      <Screen>
        <Card>
          <EmptyState
            title="Couldn't open this job"
            icon="info"
            action={
              <View style={{ gap: 10, alignSelf: "stretch" }}>
                <Button title="Try again" busy={job.loading} onPress={() => job.reload()} />
                <Button title="Back to your borewells" variant="light" onPress={goBack} />
              </View>
            }
          >
            {job.error.message}
          </EmptyState>
        </Card>
      </Screen>
    );
  }

  const step = customerStepIndex(job.data.status);
  const approved = q?.status === "approved";
  const rejected = q?.status === "rejected";

  return (
    <Screen {...refresh}>
      <PageHeader
        eyebrow={`${shortId(jobId)} · ${jobTypeLabel(job.data.job_type, true)}`}
        title={area ? `${area.name} borewell` : "Your borewell"}
        subtitle={area ? `${area.name}, ${area.district}` : formatCoords(job.data.location.lat, job.data.location.lng)}
        right={<Badge tone={stageTone(job.data.status)}>{STAGE_LABELS[job.data.status]}</Badge>}
      />

      <Card dark>
        <Eyebrow dark>Now</Eyebrow>
        <Title dark size={25}>{headline(job.data.status, q)}</Title>
        <CustomerSteps status={job.data.status} dark />
      </Card>

      <LoadError load={job} />
      <LoadError load={quote} />

      {!q && quote.loading && (
        <Card>
          <SkeletonBlock width="45%" height={18} />
          <SkeletonBlock height={80} radius={16} />
        </Card>
      )}

      {!q && !quote.loading && !quote.error && (
        <Card>
          <Row gap={12}>
            <Icon name="clock" size={22} />
            <View style={{ flex: 1, gap: 2 }}>
              <Body size={16} weight="700">Waiting for your quote</Body>
              <Body size={13} muted>Your contractor is preparing it. This page updates by itself.</Body>
            </View>
          </Row>
        </Card>
      )}

      {q && (
        <Card>
          <Row>
            <Title size={20}>Your quotation</Title>
            <View style={{ flex: 1 }} />
            {approved && <Badge tone="green">Approved</Badge>}
            {rejected && <Badge tone="red">Changes requested</Badge>}
            {!approved && !rejected && <Badge tone="saffron">Awaiting you</Badge>}
          </Row>

          <Inset>
            <Row gap={14} align="center">
              <View style={{ flex: 1, gap: 6 }}>
                <Body size={13} muted>Expected depth</Body>
                <Amount size={26}>{q.estimated_depth_range.min_ft}–{q.estimated_depth_range.max_ft} ft</Amount>
                <View style={{ alignSelf: "flex-start" }}>
                  <Badge tone={confidenceTone(q.estimated_depth_range.confidence)}>
                    {capitalise(q.estimated_depth_range.confidence)} confidence
                  </Badge>
                </View>
              </View>
              <DepthGauge
                min={q.estimated_depth_range.min_ft}
                max={q.estimated_depth_range.max_ft}
                water={area?.estimated_water_depth_ft}
                height={190}
                width={104}
              />
            </Row>
            <Body size={13} muted>
              Depth is only certain while drilling.
              {q.depth_overage_rate_per_ft
                ? ` Past ${q.estimated_depth_range.max_ft} ft, each extra foot costs ${formatInr(q.depth_overage_rate_per_ft)}.`
                : ""}
            </Body>
          </Inset>

          <View style={{ gap: 8 }}>
            {q.line_items.map((item, i) => (
              <ReceiptRow key={`${item.label}-${i}`} label={item.label} amount={formatInr(item.amount)} />
            ))}
            <ReceiptRow label="Service charge" amount={formatInr(q.margin_amount)} />
          </View>

          <TotalBar amount={formatInr(q.total_estimate)} />

          {!approved && !rejected && (
            <>
              <Body size={13} muted>Review the depth range and the cost breakdown, then approve or ask your contractor for a revised quote.</Body>
              {/* Stacked, primary first: side by side, "Ask for changes" truncates on a phone. */}
              <View style={{ gap: 10 }}>
                <Button title="Approve quotation" variant="saffron" onPress={() => { action.setError(null); setConfirm("approve"); }} />
                <Button title="Ask for changes" variant="light" onPress={() => { action.setError(null); setConfirm("reject"); }} />
              </View>
            </>
          )}

          {rejected && (
            <Alert tone="info">
              You asked for changes. Your contractor will send a new version - it will appear here.
            </Alert>
          )}
        </Card>
      )}

      {completion.data && (
        <Card>
          <Title size={20}>Final result</Title>
          <Row gap={24} style={{ flexWrap: "wrap" }}>
            <KeyValue k="Actual depth" v={`${completion.data.actual_depth_ft} ft`} />
            <KeyValue k="Quoted" v={formatInr(completion.data.quoted_total)} />
            <KeyValue k="Final cost" v={formatInr(completion.data.actual_cost)} />
          </Row>
          {Number(completion.data.depth_overage_charge) > 0 && (
            <KeyValue k="Extra depth charge" v={formatInr(completion.data.depth_overage_charge)} />
          )}
        </Card>
      )}

      <Card style={{ padding: 0, overflow: "hidden" }}>
        <SiteMap marker={job.data.location} center={job.data.location} zoom={13} interactive={false} height={160} />
        <View style={{ padding: 16, gap: 2 }}>
          <Body weight="600">{area ? `${area.name}, ${area.district}` : "Site location"}</Body>
          <Body size={12} muted style={{ fontVariant: ["tabular-nums"] }}>
            {formatCoords(job.data.location.lat, job.data.location.lng)}
          </Body>
        </View>
      </Card>

      <Card>
        <Title size={20}>What happens next</Title>
        <Step n={1} text="Your contractor books a rig near your site." />
        <Step n={2} text="Drilling starts on the agreed day." />
        <Step n={3} text="Actual depth and final cost are recorded here when the job closes." />
        {step >= 3 && <Alert tone="info">Drilling has started. Updates appear here as your contractor logs them.</Alert>}
      </Card>

      <Confirm
        visible={confirm === "approve"}
        title="Approve this quotation?"
        body={q ? `You're approving ${formatInr(q.total_estimate)} for a depth of ${q.estimated_depth_range.min_ft}–${q.estimated_depth_range.max_ft} ft. Your contractor then books a rig for your site.` : ""}
        confirmLabel="Approve"
        busy={action.busy}
        error={action.error}
        onConfirm={handleApprove}
        onClose={() => setConfirm(null)}
      />
      <Confirm
        visible={confirm === "reject"}
        title="Ask for changes?"
        body="Your contractor will be able to send a new version of this quote. Nothing is charged."
        confirmLabel="Send request"
        busy={action.busy}
        error={action.error}
        onConfirm={handleReject}
        onClose={() => setConfirm(null)}
      />
      <Toast message={toast} />
    </Screen>
  );
}

function Step({ n, text }) {
  return (
    <Row gap={10} align="flex-start">
      <View
        style={{
          width: 22, height: 22, borderRadius: 11, backgroundColor: colors.ground,
          alignItems: "center", justifyContent: "center", marginTop: 1,
        }}
      >
        <Body size={12} weight="700">{n}</Body>
      </View>
      <Body size={14} style={{ flex: 1 }}>{text}</Body>
    </Row>
  );
}

function headline(status, quote) {
  if (status === "service_history") return "Job complete";
  if (status === "completion" || status === "payment") return "Drilling finished";
  if (status === "drilling" || status === "progress") return "Drilling in progress";
  if (quote?.status === "approved") return "Quotation approved";
  if (quote?.status === "rejected") return "Waiting for a revised quote";
  if (quote) return "Your quote is ready";
  return "Request received";
}

function JobSkeleton() {
  return (
    <Screen>
      <View style={{ gap: 10, paddingTop: 4 }}>
        <SkeletonBlock width="35%" height={12} />
        <SkeletonBlock width="70%" height={28} radius={10} />
      </View>
      <Card dark>
        <SkeletonBlock width="25%" height={12} style={{ backgroundColor: colors.chrome3 }} />
        <SkeletonBlock width="60%" height={24} style={{ backgroundColor: colors.chrome3 }} />
      </Card>
      <SkeletonList count={2} label="Loading your job" tile={false} />
    </Screen>
  );
}
