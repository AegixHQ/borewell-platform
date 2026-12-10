/**
 * The admin's overview: job activity first, then
 * where every job sits, who is on the platform, and the latest jobs. Read-only
 * on purpose - every figure here comes from endpoints the admin role already
 * has, and tapping a job opens the same job screen the contractor uses.
 */
import { useMemo } from "react";
import { View } from "react-native";
import {
  PLATFORM_SPINE_URL, listMyJobs, listUsers,
} from "../../services/platform";
import {
  PHASES, STAGE_LABELS, colors, formatRelative, jobTypeLabel, phaseOf, shortId, stageTone,
} from "../../theme";
import { useLoad, useRefresh } from "../../lib/hooks";
import { useNav } from "../../lib/nav";
import { useSession } from "../../lib/session";
import { PageHeader } from "../../components/AppShell";
import {
  Amount, Badge, Body, Button, Card, EmptyState, Icon, JobTypeIcon, LoadError, Row, Screen, SectionTitle,
  SkeletonBlock, SkeletonList, StatTile, Tile, Title,
} from "../../components/ui";

const RECENT_JOBS = 6;

export default function AdminOverview() {
  const { session } = useSession();
  const { navigate } = useNav();

  const jobs = useLoad(() => listMyJobs(PLATFORM_SPINE_URL, session.token), [session.token], { pollMs: 30000 });
  const users = useLoad(() => listUsers(PLATFORM_SPINE_URL, session.token), [session.token]);

  const list = useMemo(() => jobs.data || [], [jobs.data]);
  const byPhase = useMemo(() => {
    const counts = Object.fromEntries(PHASES.map((p) => [p.key, 0]));
    list.forEach((j) => { counts[phaseOf(j.status).key] += 1; });
    return counts;
  }, [list]);

  const people = useMemo(() => {
    const counts = { customer: 0, contractor: 0, resource_owner: 0, admin: 0 };
    (users.data || []).forEach((u) => { counts[u.role] = (counts[u.role] || 0) + 1; });
    return counts;
  }, [users.data]);

  const loading = (jobs.loading && !jobs.data);
  const refresh = useRefresh(jobs, users);
  const peak = Math.max(1, ...PHASES.map((p) => byPhase[p.key] ?? 0));

  return (
    <Screen {...refresh}>
      <PageHeader
        title="Overview"
        subtitle={jobs.data && users.data ? `${list.length} jobs · ${users.data.length} accounts` : "Platform activity at a glance"}
      />

      <LoadError load={jobs} />
      <LoadError load={users} />

      <Row gap={10}>
        <StatTile label="Jobs in progress" value={loading ? "–" : list.filter((job) => job.status !== "service_history").length} sub="active jobs" icon="board" />
        <StatTile label="Drilling now" value={loading ? "–" : byPhase.drilling ?? 0} sub="rigs on site" icon="truck" />
      </Row>

      <Card>
        <Title size={19}>Jobs by stage</Title>
        {PHASES.map((phase) => {
          const count = byPhase[phase.key] ?? 0;
          return (
            <View key={phase.key} accessible accessibilityLabel={`${phase.label}: ${loading ? "loading" : count}`} style={{ gap: 6 }}>
              <Row>
                <Body weight="600" style={{ flex: 1 }}>{phase.label}</Body>
                {loading
                  ? <SkeletonBlock width={24} height={14} />
                  : <Body weight="700" style={{ fontVariant: ["tabular-nums"] }}>{count}</Body>}
              </Row>
              <View style={{ height: 6, borderRadius: 3, backgroundColor: colors.sunk, overflow: "hidden" }}>
                <View style={{ width: `${loading ? 0 : (count / peak) * 100}%`, height: 6, borderRadius: 3, backgroundColor: count ? colors.chrome : "transparent" }} />
              </View>
            </View>
          );
        })}
      </Card>

      <Card>
        <Row>
          <Title size={19} style={{ flex: 1 }}>People</Title>
          <Button title="Manage" variant="light" size="sm" onPress={() => navigate("admin.people")} />
        </Row>
        <Row gap={10}>
          <Count label="Customers" value={users.data ? people.customer : "–"} onPress={() => navigate("admin.people", { role: "customer" })} />
          <Count label="Contractors" value={users.data ? people.contractor : "–"} onPress={() => navigate("admin.people", { role: "contractor" })} />
          <Count label="Rig owners" value={users.data ? people.resource_owner : "–"} onPress={() => navigate("admin.people", { role: "resource_owner" })} />
        </Row>
      </Card>

      <SectionTitle count={jobs.data ? Math.min(list.length, RECENT_JOBS) : undefined}>Latest jobs</SectionTitle>
      {loading && <SkeletonList count={3} label="Loading jobs" />}
      {jobs.data && list.length === 0 && (
        <Card><EmptyState title="No jobs yet" icon="board">Jobs appear here as soon as a customer or contractor opens one.</EmptyState></Card>
      )}
      {list.slice(0, RECENT_JOBS).map((job) => (
        <Card
          key={job.job_id}
          onPress={() => navigate("admin.job", { jobId: job.job_id })}
          accessibilityLabel={`${job.walk_in && job.customer_name ? job.customer_name : jobTypeLabel(job.job_type, true)}, ${shortId(job.job_id)}, ${STAGE_LABELS[job.status]}`}
          accessibilityHint="Opens the job, read-only"
        >
          <Row gap={12}>
            <Tile><JobTypeIcon jobType={job.job_type} /></Tile>
            <View style={{ flex: 1, gap: 2 }}>
              <Body size={16} weight="700" numberOfLines={1}>{job.walk_in && job.customer_name ? job.customer_name : jobTypeLabel(job.job_type, true)}</Body>
              <Body size={12} muted style={{ fontVariant: ["tabular-nums"] }}>{shortId(job.job_id)} · {formatRelative(job.created_at)}</Body>
            </View>
            <Badge tone={stageTone(job.status)}>{STAGE_LABELS[job.status]}</Badge>
            <Icon name="chevronRight" size={16} color={colors.muted} />
          </Row>
        </Card>
      ))}
    </Screen>
  );
}

function Count({ label, value, onPress }) {
  return (
    <Card
      onPress={onPress}
      accessibilityLabel={`${label}: ${value ?? 0}`}
      accessibilityHint={`Opens ${label.toLowerCase()} accounts`}
      style={{ flex: 1, backgroundColor: colors.ground, borderRadius: 16, padding: 12, gap: 4 }}
    >
      <Amount size={22}>{value ?? 0}</Amount>
      <Body size={11} muted numberOfLines={1}>{label}</Body>
    </Card>
  );
}
