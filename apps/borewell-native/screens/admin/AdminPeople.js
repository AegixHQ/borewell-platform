/**
 * Everyone on the platform, and the one thing only an admin can do here: add a
 * contractor. The admin picks the password (or generates one) and hands it over
 * out of band - the server never returns it, so after a successful add this
 * screen shows the credentials once, in the sheet, and nowhere else.
 */
import { useMemo, useState } from "react";
import { View } from "react-native";
import { PLATFORM_SPINE_URL, approveContractorApplication, createContractor, listContractorApplications, listUsers, rejectContractorApplication, updateUser } from "../../services/platform";
import { colors, formatRelative } from "../../theme";
import { assertValid, chain, emailError, generatePassword, normaliseEmail, passwordError, phoneError, useFieldRefs } from "../../lib/form";
import { useAction, useLoad, useRefresh, useToast } from "../../lib/hooks";
import { useSession } from "../../lib/session";
import { PageHeader } from "../../components/AppShell";
import {
  Alert, Avatar, Badge, Body, Button, Card, Confirm, EmptyState, Field, Icon, Input, Inset, KeyValue, LoadError, Pills, Row, Screen,
  SectionTitle, Sheet, SkeletonList, Toast,
} from "../../components/ui";

const ROLE_FILTERS = [
  { value: "all", label: "All" },
  { value: "customer", label: "Customers" },
  { value: "contractor", label: "Contractors" },
  { value: "resource_owner", label: "Rig owners" },
  { value: "admin", label: "Admins" },
];
const ROLE_LABELS = { customer: "Customer", contractor: "Contractor", resource_owner: "Rig owner", admin: "Admin" };
const ROLE_TONES = { customer: "neutral", contractor: "saffron", resource_owner: "slate", admin: "green" };
// UserSummary.status - only the non-default states get a badge.
const STATUS_BADGES = { pending: ["Pending approval", "saffron"], rejected: ["Rejected", "red"] };

export default function AdminPeople({ params }) {
  const { session } = useSession();
  const initialFilter = ROLE_FILTERS.some((item) => item.value === params?.role) ? params.role : "all";
  const [filter, setFilter] = useState(initialFilter);
  const [adding, setAdding] = useState(false);
  const [selectedUser, setSelectedUser] = useState(null);
  const [toast, setToast] = useToast();
  const [query, setQuery] = useState("");
  // { application, decision: "approve" | "reject" } while the confirm sheet is open
  const [reviewing, setReviewing] = useState(null);
  const review = useAction();

  const applications = useLoad(() => listContractorApplications(PLATFORM_SPINE_URL, session.token), [session.token]);
  const users = useLoad(() => listUsers(PLATFORM_SPINE_URL, session.token), [session.token]);

  const counts = useMemo(() => {
    const out = { all: (users.data || []).length };
    (users.data || []).forEach((u) => { out[u.role] = (out[u.role] || 0) + 1; });
    return out;
  }, [users.data]);
  const needle = query.trim().toLowerCase();
  const shown = (users.data || []).filter((u) => (filter === "all" || u.role === filter)
    && (!needle || String(u.email).toLowerCase().includes(needle) || String(u.phone || "").includes(needle)));
  const pendingCount = applications.data?.length;
  const refresh = useRefresh(applications, users);

  async function decide() {
    const { application, decision } = reviewing;
    await review.run(async () => {
      if (decision === "approve") await approveContractorApplication(PLATFORM_SPINE_URL, session.token, application.user_id);
      else await rejectContractorApplication(PLATFORM_SPINE_URL, session.token, application.user_id);
      setReviewing(null);
      setToast(decision === "approve" ? `${application.email} approved` : "Application rejected");
      await Promise.all([applications.reload(), users.reload({ quiet: true })]);
    });
  }

  return (
    <Screen {...refresh}>
      <PageHeader
        title="People"
        subtitle={pendingCount
          ? `${pendingCount} contractor ${pendingCount === 1 ? "application needs" : "applications need"} a decision`
          : "Every account on the platform"}
      />

      <Button title="Add contractor" variant="saffron" trailing onPress={() => setAdding(true)} />

      <SectionTitle count={pendingCount}>Contractor applications</SectionTitle>
      <LoadError load={applications} />
      {applications.loading && !applications.data && <SkeletonList count={1} label="Loading applications" />}
      {applications.data?.length === 0 && (
        <Card>
          <EmptyState title="No pending applications" icon="check">New contractor sign-ups will appear here for you to approve.</EmptyState>
        </Card>
      )}
      {(applications.data || []).map((application) => (
        <Card key={application.user_id}>
          <Row gap={12}>
            <Avatar initials={(application.email || "?").slice(0, 2).toUpperCase()} />
            <View style={{ flex: 1, gap: 3 }}>
              <Body weight="700" numberOfLines={1}>{application.email}</Body>
              <Body size={12} muted>
                {application.phone || "No phone"} · applied {application.created_at ? formatRelative(application.created_at) : "just now"}
              </Body>
            </View>
            <Badge tone="saffron">Pending</Badge>
          </Row>
          <Row gap={8}>
            <Button
              title="Reject"
              accessibilityLabel={`Reject ${application.email}`}
              variant="light"
              style={{ flex: 1 }}
              onPress={() => { review.setError(null); setReviewing({ application, decision: "reject" }); }}
            />
            <Button
              title="Approve"
              accessibilityLabel={`Approve ${application.email}`}
              style={{ flex: 1 }}
              onPress={() => { review.setError(null); setReviewing({ application, decision: "approve" }); }}
            />
          </Row>
        </Card>
      ))}

      <SectionTitle count={users.data ? counts.all : undefined}>Accounts</SectionTitle>
      <Input
        value={query}
        onChangeText={setQuery}
        placeholder="Search by email or phone"
        accessibilityLabel="Search accounts by email or phone"
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        clearButtonMode="while-editing"
      />
      <Pills
        accessibilityLabel="Filter accounts by role"
        value={filter}
        onChange={setFilter}
        options={ROLE_FILTERS.map((f) => ({ ...f, count: counts[f.value] ?? 0 }))}
      />

      <LoadError load={users} />
      {users.loading && !users.data && <SkeletonList count={3} label="Loading accounts" />}
      {users.data && shown.length === 0 && (
        <Card>
          <EmptyState
            title={needle ? "No matching accounts" : "No accounts here"}
            icon="search"
            action={needle || filter !== "all"
              ? <Button title="Clear search and filter" variant="light" size="sm" onPress={() => { setQuery(""); setFilter("all"); }} />
              : undefined}
          >
            {needle ? `Nothing matches "${query.trim()}"${filter !== "all" ? " in this role" : ""}.` : "Nobody has this role yet."}
          </EmptyState>
        </Card>
      )}

      {shown.map((user) => {
        const statusBadge = STATUS_BADGES[user.status];
        return (
          <Card
            key={user.user_id}
            onPress={() => setSelectedUser(user)}
            accessibilityLabel={`Open account details for ${user.email}`}
            accessibilityHint="Opens account details and contact editing"
          >
            <Row gap={12}>
              <Avatar initials={(user.email || "?").slice(0, 2).toUpperCase()} tone={user.role === "contractor" ? "saffron" : "neutral"} />
              <View style={{ flex: 1, gap: 2, minWidth: 0 }}>
                <Body size={15} weight="700" numberOfLines={1}>{user.email}</Body>
                <Body size={12} muted numberOfLines={1}>
                  {user.phone ? `${user.phone} · ` : ""}joined {user.created_at ? formatRelative(user.created_at) : "—"}
                </Body>
              </View>
              <View style={{ alignItems: "flex-end", gap: 4 }}>
                <Badge tone={ROLE_TONES[user.role] || "neutral"}>{ROLE_LABELS[user.role] || user.role}</Badge>
                {statusBadge && <Badge tone={statusBadge[1]}>{statusBadge[0]}</Badge>}
              </View>
              <Icon name="chevronRight" size={16} color={colors.muted} />
            </Row>
          </Card>
        );
      })}

      <Confirm
        visible={!!reviewing}
        title={reviewing?.decision === "approve" ? "Approve this contractor?" : "Reject this application?"}
        body={reviewing?.decision === "approve"
          ? `${reviewing.application.email} will be able to sign in to the contractor workspace and receive customer requests.`
          : reviewing ? `${reviewing.application.email} won't be able to sign in as a contractor. This can't be undone from the app.` : ""}
        confirmLabel={reviewing?.decision === "approve" ? "Approve" : "Reject"}
        tone={reviewing?.decision === "reject" ? "danger" : undefined}
        busy={review.busy}
        error={review.error}
        onConfirm={decide}
        onClose={() => setReviewing(null)}
      />

      {selectedUser && (
        <UserDetailsSheet
          user={selectedUser}
          token={session.token}
          onClose={() => setSelectedUser(null)}
          onUpdated={async (updated) => {
            setSelectedUser(updated);
            setToast("Account details updated");
            await users.reload({ quiet: true });
          }}
        />
      )}

      {adding && (
        <AddContractorSheet
          token={session.token}
          onClose={() => setAdding(false)}
          onAdded={async () => { setToast("Contractor added"); await users.reload(); }}
        />
      )}
      <Toast message={toast} />
    </Screen>
  );
}

function UserDetailsSheet({ user, token, onClose, onUpdated }) {
  const action = useAction();
  const [editingPhone, setEditingPhone] = useState(false);
  const [phone, setPhone] = useState(user.phone || "");

  async function savePhone() {
    await action.run(async () => {
      const updated = await updateUser(PLATFORM_SPINE_URL, token, user.user_id, {
        phone: phone.trim() || null,
      });
      await onUpdated(updated);
      setEditingPhone(false);
    });
  }

  const status = STATUS_BADGES[user.status];
  return (
    <Sheet
      visible
      title="Account details"
      onClose={onClose}
      actions={editingPhone ? (
        <Row gap={8}>
          <Button title="Cancel" variant="light" style={{ flex: 1 }} disabled={action.busy} onPress={() => { setPhone(user.phone || ""); setEditingPhone(false); }} />
          <Button title={action.busy ? "Saving…" : "Save phone"} style={{ flex: 1 }} busy={action.busy} onPress={savePhone} />
        </Row>
      ) : <Button title="Edit phone" onPress={() => setEditingPhone(true)} />}
    >
      <Row gap={12}>
        <Avatar initials={(user.email || "?").slice(0, 2).toUpperCase()} tone={user.role === "contractor" ? "saffron" : "neutral"} />
        <View style={{ flex: 1, gap: 3 }}>
          <Body weight="700">{user.email}</Body>
          <Body size={12} muted>{ROLE_LABELS[user.role] || user.role}</Body>
        </View>
        <Badge tone={status?.[1] || "green"}>{status?.[0] || "Active"}</Badge>
      </Row>
      <Inset>
        <KeyValue k="Account ID" v={user.user_id} />
        <KeyValue k="Email" v={user.email} />
        <KeyValue k="Role" v={ROLE_LABELS[user.role] || user.role} />
        <KeyValue k="Status" v={user.status || "active"} />
        <KeyValue k="Joined" v={user.created_at ? formatRelative(user.created_at) : "—"} />
      </Inset>
      {editingPhone ? (
        <Field label="Phone" hint="Enter a 10-digit Indian mobile number, optionally with +91.">
          <Input value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="98765 43210" />
        </Field>
      ) : (
        <Inset>
          <KeyValue k="Phone" v={user.phone || "Not provided"} />
        </Inset>
      )}
      <Body size={12} muted>Email, role and approval status are protected account identity fields. Use the contractor application actions to approve or reject access.</Body>
      {!!action.error && <Alert>{action.error}</Alert>}
    </Sheet>
  );
}

function AddContractorSheet({ token, onClose, onAdded }) {
  const action = useAction();
  const refs = useFieldRefs(3); // email, phone, password
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [created, setCreated] = useState(null); // credentials, shown once after success

  async function submit() {
    await action.run(async () => {
      assertValid({
        email: emailError(email),
        phone: phoneError(phone),
        password: passwordError(password),
      });
      const cleanEmail = normaliseEmail(email);
      await createContractor(PLATFORM_SPINE_URL, token, { email: cleanEmail, password, phone: phone.trim() });
      setCreated({ email: cleanEmail, password });
      await onAdded();
    });
  }

  if (created) {
    return (
      <Sheet visible title="Contractor added" onClose={onClose} actions={<Button title="Done" onPress={onClose} />}>
        <Alert tone="ok">Share these sign-in details with them now - the password is not shown again.</Alert>
        <Inset>
          <KeyValue k="Email" v={created.email} />
          <KeyValue k="Password" v={created.password} />
        </Inset>
        <Body size={13} muted>They sign in with these on the normal sign-in screen and land on the contractor workspace.</Body>
      </Sheet>
    );
  }

  return (
    <Sheet
      visible
      title="Add contractor"
      onClose={onClose}
      actions={
        <Row gap={10}>
          <Button title="Cancel" variant="light" style={{ flex: 1 }} disabled={action.busy} onPress={onClose} />
          <Button title={action.busy ? "Adding…" : "Add contractor"} style={{ flex: 1.4 }} busy={action.busy} onPress={submit} />
        </Row>
      }
    >
      <Field label="Email" error={action.fieldErrors.email}>
        <Input
          value={email}
          onChangeText={(v) => { setEmail(v); action.clearFieldError("email"); }}
          placeholder="contractor@example.com"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          {...chain(refs, 0, submit)}
        />
      </Field>
      <Field label="Phone" optional error={action.fieldErrors.phone}>
        <Input
          value={phone}
          onChangeText={(v) => { setPhone(v); action.clearFieldError("phone"); }}
          placeholder="98765 43210"
          keyboardType="phone-pad"
          {...chain(refs, 1, submit)}
        />
      </Field>
      <Field label="Password" hint="At least 8 characters. You hand this over; it is not emailed." error={action.fieldErrors.password}>
        <Input
          value={password}
          onChangeText={(v) => { setPassword(v); action.clearFieldError("password"); }}
          placeholder="Choose or generate one"
          autoCapitalize="none"
          autoCorrect={false}
          {...chain(refs, 2, submit)}
        />
      </Field>
      <Button
        title="Generate a password"
        variant="light"
        size="sm"
        onPress={() => { setPassword(generatePassword()); action.clearFieldError("password"); }}
      />
      {!!action.error && <Alert>{action.error}</Alert>}
    </Sheet>
  );
}

