import { useCallback, useEffect, useState } from "react";
import { PLATFORM_SPINE_URL } from "shared-ui";

export default function AdminDashboard({ session }) {
  const [applications, setApplications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const loadApplications = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(PLATFORM_SPINE_URL + "/v1/admin/contractor-applications", {
        headers: { Authorization: "Bearer " + session.token },
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.error?.message || "Could not load contractor applications.");
      setApplications(body);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [session.token]);

  useEffect(() => { void loadApplications(); }, [loadApplications]);

  async function review(application, decision) {
    setBusyId(application.user_id);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(
        PLATFORM_SPINE_URL + "/v1/admin/contractor-applications/" + application.user_id + "/" + decision,
        {
          method: "POST",
          headers: { Authorization: "Bearer " + session.token },
        }
      );
      const body = await response.json();
      if (!response.ok) throw new Error(body?.error?.message || "Could not update this application.");
      setNotice(application.email + (decision === "approve" ? " approved." : " rejected."));
      await loadApplications();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <main style={{ maxWidth: 760, margin: "40px auto", padding: 24, fontFamily: "system-ui, sans-serif" }}>
      <h1>Admin · Contractor applications</h1>
      <p>Review contractor sign-ups before they can access customer jobs.</p>
      <button type="button" onClick={loadApplications} disabled={loading}>Refresh</button>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {loading && <p>Loading applications…</p>}
      {!loading && applications.length === 0 && <p>No pending contractor applications.</p>}
      <section aria-label="Pending contractor applications">
        {applications.map((application) => (
          <article key={application.user_id} style={{ border: "1px solid #ddd", borderRadius: 12, padding: 18, marginTop: 14 }}>
            <h2 style={{ fontSize: 18 }}>{application.email}</h2>
            <p>{application.phone || "No phone provided"}</p>
            <p>Submitted {application.created_at ? new Date(application.created_at).toLocaleString() : "recently"}</p>
            <button type="button" onClick={() => review(application, "reject")} disabled={busyId !== null}>
              {busyId === application.user_id ? "Saving…" : "Reject"}
            </button>
            {" "}
            <button type="button" onClick={() => review(application, "approve")} disabled={busyId !== null}>
              {busyId === application.user_id ? "Saving…" : "Approve"}
            </button>
          </article>
        ))}
      </section>
    </main>
  );
}
