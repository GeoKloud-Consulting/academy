import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const INITIAL_PASSWORD = "1234567890";

const allowedOrigins = new Set([
  "https://academy.geokloudconsulting.com",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:8000",
  "http://127.0.0.1:8000",
  "http://localhost:8080",
  "http://127.0.0.1:8080",
]);

const headersFor = (origin: string | null) => ({
  "Access-Control-Allow-Origin":
    origin && allowedOrigins.has(origin)
      ? origin
      : "https://academy.geokloudconsulting.com",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
});

function response(
  body: Record<string, unknown>,
  status: number,
  origin: string | null,
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...headersFor(origin),
      "Content-Type": "application/json",
    },
  });
}

function validUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      .test(value);
}

function validEmail(value: unknown): value is string {
  return typeof value === "string" &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) &&
    value.length <= 254;
}

function cleanName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  return name.length >= 2 && name.length <= 120 ? name : null;
}

async function countCreatedRecords(
  db: ReturnType<typeof createClient>,
  table: string,
  column: string,
  userId: string,
  projection = "id",
) {
  const { count, error } = await db
    .from(table)
    .select(projection, { count: "exact" })
    .eq(column, userId)
    .limit(1);

  // A HEAD request can hide the actual PostgREST error body.
  if (error) {
    console.error("Deletion dependency check failed:", table, column, error);
    throw new Error(`Could not inspect ${table}.${column}: ${error.message} (code: ${error.code || "unknown"})`);
  }
  if (typeof count !== "number") {
    throw new Error(`Could not confirm the dependency count for ${table}.${column}.`);
  }
  return count;
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");

  if (req.method === "OPTIONS") {
    return new Response("ok", {
      headers: headersFor(origin),
    });
  }

  if (req.method !== "POST") {
    return response({ error: "Method not allowed." }, 405, origin);
  }

  if (origin && !allowedOrigins.has(origin)) {
    return response({ error: "Origin not allowed." }, 403, origin);
  }

  try {
    const authorization = req.headers.get("Authorization");

    if (!authorization?.startsWith("Bearer ")) {
      return response({ error: "Authentication required." }, 401, origin);
    }

    const token = authorization.slice(7);

    const authClient = createClient(
      SUPABASE_URL,
      SUPABASE_ANON_KEY,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      },
    );

    const { data: authData, error: authError } =
      await authClient.auth.getUser(token);

    if (authError || !authData.user) {
      return response({ error: "Invalid or expired session." }, 401, origin);
    }

    const caller = authData.user;

    const db = createClient(
      SUPABASE_URL,
      SUPABASE_SERVICE_ROLE_KEY,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      },
    );

    const body = await req.json();
    const operation = body?.operation;

    if (typeof operation !== "string") {
      return response({ error: "An operation is required." }, 400, origin);
    }

    // Users can complete their own forced password change.
    // The password is changed server-side before the profile flag is cleared.
    if (operation === "complete_password_change") {
      const password = body.password;

      if (
        typeof password !== "string" ||
        password.length < 10 ||
        password.length > 128
      ) {
        return response(
          { error: "Choose a password containing at least 10 characters." },
          400,
          origin,
        );
      }

      const { data: profile, error: profileError } = await db
        .from("profiles")
        .select("id, account_status, must_change_password")
        .eq("id", caller.id)
        .maybeSingle();

      if (profileError || !profile) {
        return response({ error: "Portal profile not found." }, 404, origin);
      }

      if (profile.account_status !== "active") {
        return response({ error: "This account is inactive." }, 403, origin);
      }

      if (!profile.must_change_password) {
        return response(
          { error: "A password change is not currently required." },
          400,
          origin,
        );
      }

      const { error: passwordError } = await db.auth.admin.updateUserById(
        caller.id,
        { password },
      );

      if (passwordError) {
        return response({ error: passwordError.message }, 400, origin);
      }

      const { error: updateError } = await db
        .from("profiles")
        .update({
          must_change_password: false,
          updated_at: new Date().toISOString(),
        })
        .eq("id", caller.id);

      if (updateError) {
        return response(
          {
            error: "Password changed, but the profile update failed. Contact an administrator.",
          },
          500,
          origin,
        );
      }

      return response(
        { success: true, message: "Password changed successfully." },
        200,
        origin,
      );
    }

    // All other operations require an active administrator.
    const { data: administrator, error: adminError } = await db
      .from("profiles")
      .select("id, role, account_status, must_change_password")
      .eq("id", caller.id)
      .maybeSingle();

    if (
      adminError ||
      !administrator ||
      administrator.role !== "administrator" ||
      administrator.account_status !== "active" ||
      administrator.must_change_password !== false
    ) {
      return response(
        { error: "Active administrator access is required." },
        403,
        origin,
      );
    }

    // List portal users.
    if (operation === "list_users") {
      const { data, error } = await db
        .from("profiles")
        .select(
          "id, full_name, email, role, account_status, must_change_password, deactivated_at, created_at",
        )
        .order("created_at", { ascending: false });

      if (error) throw error;

      return response({ success: true, users: data ?? [] }, 200, origin);
    }

    // Create a mentor or mentee.
    if (operation === "create_user") {
      const fullName = cleanName(body.full_name);
      const email = typeof body.email === "string"
        ? body.email.trim().toLowerCase()
        : "";
      const role = body.role;

      if (!fullName || !validEmail(email)) {
        return response(
          { error: "Enter a valid name and email address." },
          400,
          origin,
        );
      }

      if (role !== "mentor" && role !== "mentee") {
        return response(
          { error: "Only mentor and mentee accounts can be created." },
          400,
          origin,
        );
      }

      const { data: created, error: createError } =
        await db.auth.admin.createUser({
          email,
          password: INITIAL_PASSWORD,
          email_confirm: true,
          user_metadata: { full_name: fullName },
        });

      if (createError || !created.user) {
        return response(
          { error: createError?.message ?? "Could not create the Auth account." },
          400,
          origin,
        );
      }

const { data: updatedProfile, error: profileInsertError } = await db
  .from("profiles")
  .update({
    full_name: fullName,
    email,
    role,
    account_status: "active",
    must_change_password: true,
    deactivated_at: null,
    updated_at: new Date().toISOString(),
  })
  .eq("id", created.user.id)
  .select("id")
  .maybeSingle();

if (profileInsertError || !updatedProfile) {
  await db.auth.admin.deleteUser(created.user.id);

  return response(
    {
      error: "Profile creation failed. The new Auth account was rolled back.",
      details: profileInsertError?.message ??
        "The automatic profile trigger did not create a profile.",
    },
    500,
    origin,
  );
}

      if (profileInsertError) {
        await db.auth.admin.deleteUser(created.user.id);

        return response(
          {
            error: "Profile creation failed. The new Auth account was rolled back.",
            details: profileInsertError.message,
          },
          500,
          origin,
        );
      }

      return response(
        {
          success: true,
          user_id: created.user.id,
          message: "Account created successfully.",
          temporary_password: INITIAL_PASSWORD,
          must_change_password: true,
        },
        201,
        origin,
      );
    }

    // Edit a user's name and/or email.
    if (operation === "update_user") {
      const userId = body.user_id;

      if (!validUuid(userId) || userId === caller.id) {
        return response(
          { error: "A valid non-administrator target user is required." },
          400,
          origin,
        );
      }

      const { data: target, error: targetError } = await db
        .from("profiles")
        .select("id, role, account_status")
        .eq("id", userId)
        .maybeSingle();

      if (targetError || !target) {
        return response({ error: "User not found." }, 404, origin);
      }

      if (target.role === "administrator") {
        return response(
          { error: "Administrator profiles cannot be edited here." },
          403,
          origin,
        );
      }

      const updates: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
      };

      if (body.full_name !== undefined) {
        const fullName = cleanName(body.full_name);
        if (!fullName) {
          return response({ error: "Invalid full name." }, 400, origin);
        }
        updates.full_name = fullName;
      }

      if (body.email !== undefined) {
        const email = typeof body.email === "string"
          ? body.email.trim().toLowerCase()
          : "";

        if (!validEmail(email)) {
          return response({ error: "Invalid email address." }, 400, origin);
        }

        const { error: emailError } = await db.auth.admin.updateUserById(
          userId,
          { email, email_confirm: true },
        );

        if (emailError) {
          return response({ error: emailError.message }, 400, origin);
        }

        updates.email = email;
      }

      const { error: updateError } = await db
        .from("profiles")
        .update(updates)
        .eq("id", userId);

      if (updateError) {
        return response(
          {
            error: "Profile update failed. Check Auth and profile email consistency.",
            details: updateError.message,
          },
          500,
          origin,
        );
      }

      return response({ success: true, message: "User updated." }, 200, origin);
    }

    // Activate or deactivate a user.
    if (operation === "set_account_status") {
      const userId = body.user_id;
      const status = body.status;

      if (
        !validUuid(userId) ||
        userId === caller.id ||
        !["active", "inactive"].includes(status)
      ) {
        return response({ error: "Invalid account-status request." }, 400, origin);
      }

      const { data: target, error: targetError } = await db
        .from("profiles")
        .select("id, role")
        .eq("id", userId)
        .maybeSingle();

      if (targetError || !target) {
        return response({ error: "User not found." }, 404, origin);
      }

      if (target.role === "administrator") {
        return response(
          { error: "Administrator accounts cannot be changed here." },
          403,
          origin,
        );
      }

      const { error } = await db
        .from("profiles")
        .update({
          account_status: status,
          deactivated_at: status === "inactive"
            ? new Date().toISOString()
            : null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", userId);

      if (error) throw error;

      return response(
        {
          success: true,
          message: status === "active"
            ? "Account reactivated."
            : "Account deactivated.",
        },
        200,
        origin,
      );
    }

    // Assign a mentor to a cohort.
    if (operation === "assign_mentor") {
      const { user_id: mentorId, cohort_id: cohortId } = body;

      if (!validUuid(mentorId) || !validUuid(cohortId)) {
        return response({ error: "Invalid mentor or cohort ID." }, 400, origin);
      }

      const { data: mentor } = await db
        .from("profiles")
        .select("id, role, account_status")
        .eq("id", mentorId)
        .maybeSingle();

      if (
        !mentor ||
        mentor.role !== "mentor" ||
        mentor.account_status !== "active"
      ) {
        return response(
          { error: "Select an active mentor account." },
          400,
          origin,
        );
      }

      const { data: cohort } = await db
        .from("cohorts")
        .select("id")
        .eq("id", cohortId)
        .maybeSingle();

      if (!cohort) {
        return response({ error: "Cohort not found." }, 404, origin);
      }

      const { error } = await db
        .from("mentor_assignments")
        .upsert(
          { mentor_id: mentorId, cohort_id: cohortId },
          { onConflict: "cohort_id,mentor_id", ignoreDuplicates: true },
        );

      if (error) throw error;

      return response({ success: true, message: "Mentor assigned." }, 200, origin);
    }

    if (operation === "remove_mentor") {
      const { user_id: mentorId, cohort_id: cohortId } = body;

      if (!validUuid(mentorId) || !validUuid(cohortId)) {
        return response({ error: "Invalid mentor or cohort ID." }, 400, origin);
      }

      const { error } = await db
        .from("mentor_assignments")
        .delete()
        .eq("mentor_id", mentorId)
        .eq("cohort_id", cohortId);

      if (error) throw error;

      return response({ success: true, message: "Mentor assignment removed." }, 200, origin);
    }

    // Atomically enrol a mentee and assign (or clear) their group in that cohort.
    // This runs only after the active administrator check above.
    if (operation === "assign_mentee_group") {
      const { user_id: menteeId, cohort_id: cohortId, group_id: groupId } = body;
      if (!validUuid(menteeId) || !validUuid(cohortId) ||
          !(groupId === null || validUuid(groupId))) {
        return response({ error: "Select a valid mentee, cohort and group (or No group)." }, 400, origin);
      }

      const { error } = await db.rpc("portal_save_mentee_assignment", {
        p_admin_id: caller.id,
        p_mentee_id: menteeId,
        p_cohort_id: cohortId,
        p_group_id: groupId,
      });

      if (error) {
        console.error("assign_mentee_group failed:", error);
        return response({
          error: "Could not save the mentee assignment.",
          details: error.message,
          code: error.code,
        }, error.code === "42501" ? 403 : error.code === "22023" ? 400 : 500, origin);
      }

      return response({
        success: true,
        message: groupId ? "Mentee enrolled and assigned to group." : "Mentee enrolled; no group assigned in this cohort.",
        cohort_id: cohortId,
        group_id: groupId,
      }, 200, origin);
    }

    // Enrol a mentee in a cohort.
    if (operation === "enrol_mentee") {
      const { user_id: menteeId, cohort_id: cohortId } = body;

      if (!validUuid(menteeId) || !validUuid(cohortId)) {
        return response({ error: "Invalid mentee or cohort ID." }, 400, origin);
      }

      const { data: mentee } = await db
        .from("profiles")
        .select("id, role, account_status")
        .eq("id", menteeId)
        .maybeSingle();

      if (
        !mentee ||
        mentee.role !== "mentee" ||
        mentee.account_status !== "active"
      ) {
        return response(
          { error: "Select an active mentee account." },
          400,
          origin,
        );
      }

      const { data: cohort } = await db
        .from("cohorts")
        .select("id")
        .eq("id", cohortId)
        .maybeSingle();

      if (!cohort) {
        return response({ error: "Cohort not found." }, 404, origin);
      }

      const { data: existing, error: lookupError } = await db
        .from("memberships").select("id,status")
        .eq("mentee_id", menteeId).eq("cohort_id", cohortId).maybeSingle();

      if (lookupError) {
        console.error("enrol_mentee lookup failed:", lookupError);
        return response({ error: "Could not check the existing enrolment.", details: lookupError.message, code: lookupError.code }, 500, origin);
      }
      if (existing?.status === "active") {
        return response({ success: true, message: "Mentee is already enrolled in this cohort." }, 200, origin);
      }
      const write = existing
        ? await db.from("memberships").update({ status: "active" }).eq("id", existing.id)
        : await db.from("memberships").insert({ mentee_id: menteeId, cohort_id: cohortId, status: "active" });
      if (write.error) {
        console.error("enrol_mentee write failed:", write.error);
        return response({ error: "Could not save the mentee enrolment.", details: write.error.message, code: write.error.code }, 500, origin);
      }
      return response({ success: true, message: "Mentee enrolled." }, 200, origin);
    }

    if (operation === "remove_mentee") {
      const { user_id: menteeId, cohort_id: cohortId } = body;

      if (!validUuid(menteeId) || !validUuid(cohortId)) {
        return response({ error: "Invalid mentee or cohort ID." }, 400, origin);
      }

      const { error } = await db
        .from("memberships")
        .delete()
        .eq("mentee_id", menteeId)
        .eq("cohort_id", cohortId);

      if (error) throw error;

      return response({ success: true, message: "Mentee enrolment removed." }, 200, origin);
    }

    // Inspect dependencies before permanent deletion.
    if (
      operation === "inspect_delete" ||
      operation === "delete_user"
    ) {
      const userId = body.user_id;

      if (!validUuid(userId) || userId === caller.id) {
        return response(
          { error: "A valid non-administrator user ID is required." },
          400,
          origin,
        );
      }

      const { data: target, error: targetError } = await db
        .from("profiles")
        .select("id, full_name, email, role, account_status")
        .eq("id", userId)
        .maybeSingle();

      if (targetError) {
        console.error("Deletion target lookup failed:", targetError);
        return response({ error: "Could not inspect the account.", details: targetError.message, code: targetError.code }, 500, origin);
      }
      if (!target) {
        return response({ error: "User not found." }, 404, origin);
      }

      if (target.role === "administrator") {
        return response(
          { error: "Administrator accounts cannot be deleted here." },
          403,
          origin,
        );
      }

      const dependencies = {
        memberships: await countCreatedRecords(db, "memberships", "mentee_id", userId),
        mentor_assignments: await countCreatedRecords(db, "mentor_assignments", "mentor_id", userId),
        group_memberships: await countCreatedRecords(db, "mentor_group_memberships", "mentee_id", userId),
        groups_led: await countCreatedRecords(db, "mentor_groups", "lead_mentor_id", userId),
        groups_created: await countCreatedRecords(db, "mentor_groups", "created_by", userId),
        group_assignments_created: await countCreatedRecords(db, "mentor_group_memberships", "assigned_by", userId),
        chat_messages_sent: await countCreatedRecords(db, "chat_messages", "sender_id", userId),
        chat_rooms_as_mentee: await countCreatedRecords(db, "chat_rooms", "mentee_id", userId),
        chat_rooms_as_mentor: await countCreatedRecords(db, "chat_rooms", "mentor_id", userId),
        weekly_task_submissions: await countCreatedRecords(db, "weekly_task_submissions", "mentee_id", userId),
        progress_reviews: await countCreatedRecords(db, "portal_progress_reviews", "mentee_id", userId, "mentee_id"),
        payback_as_graduate: await countCreatedRecords(db, "portal_payback_commitments", "graduate_id", userId, "graduate_id"),
        payback_as_mentor: await countCreatedRecords(db, "portal_payback_commitments", "mentor_id", userId, "mentor_id"),
        learning_feedback_authored: await countCreatedRecords(db, "portal_learning_feedback", "author_id", userId),
        learning_feedback_received: await countCreatedRecords(db, "portal_learning_feedback", "subject_id", userId),
        lessons_created: await countCreatedRecords(db, "lessons", "created_by", userId),
        lessons_updated: await countCreatedRecords(db, "lessons", "updated_by", userId),
        resources_created: await countCreatedRecords(db, "learning_resources", "created_by", userId),
        sessions_created: await countCreatedRecords(db, "live_sessions", "created_by", userId),
        recordings_created: await countCreatedRecords(db, "recordings", "created_by", userId),
      };

      const contentDependencies =
        dependencies.groups_led +
        dependencies.groups_created +
        dependencies.group_assignments_created +
        dependencies.weekly_task_submissions +
        dependencies.progress_reviews +
        dependencies.payback_as_graduate +
        dependencies.payback_as_mentor +
        dependencies.learning_feedback_authored +
        dependencies.learning_feedback_received +
        dependencies.lessons_created +
        dependencies.lessons_updated +
        dependencies.resources_created +
        dependencies.sessions_created +
        dependencies.recordings_created;

      if (operation === "inspect_delete") {
        return response(
          {
            success: true,
            user: target,
            dependencies,
            can_delete: contentDependencies === 0,
            note: contentDependencies > 0
              ? "Preserve group, learning, feedback and payback history. Deactivate an account with programme records rather than deleting its evidence."
              : "Deletion will remove this user's memberships, mentor assignments, group memberships and chat data under existing foreign-key rules. Private conversations may also be deleted.",
          },
          200,
          origin,
        );
      }

      if (body.confirm !== true) {
        return response(
          { error: "Explicit deletion confirmation is required." },
          400,
          origin,
        );
      }

      if (contentDependencies > 0) {
        return response(
          {
            error: "Deletion blocked because this account is referenced by group or learning records.",
            dependencies,
          },
          409,
          origin,
        );
      }

      const { error: deleteError } =
        await db.auth.admin.deleteUser(userId);

      if (deleteError) {
        return response(
          { error: deleteError.message },
          409,
          origin,
        );
      }

      return response(
        {
          success: true,
          message: "User account permanently deleted. Related memberships and mentor assignments are removed through their foreign-key rules.",
        },
        200,
        origin,
      );
    }

    return response({ error: "Unsupported operation." }, 400, origin);
  } catch (error) {
    console.error("manage-portal-users error:", error);

    return response(
      {
        error: error instanceof Error
          ? error.message
          : "An unexpected server error occurred.",
      },
      500,
      origin,
    );
  }
});
