DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gotri_scoped_writer') THEN
        CREATE ROLE gotri_scoped_writer NOLOGIN NOINHERIT NOBYPASSRLS;
    ELSIF EXISTS (
        SELECT 1 FROM pg_roles WHERE rolname = 'gotri_scoped_writer'
            AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolinherit OR rolcreaterole OR rolcreatedb OR rolreplication)
    ) THEN
        RAISE EXCEPTION 'A função de gravação Gotri existente tem privilégios incompatíveis.';
    END IF;
END $$;
GRANT gotri_scoped_writer TO CURRENT_USER;
GRANT USAGE ON SCHEMA public TO gotri_scoped_writer;

CREATE FUNCTION public.gotri_write_plan(target_id text, coach_only boolean DEFAULT false)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog
AS $$
    SELECT public.gotri_read_athlete(target_id) AND EXISTS (
        SELECT 1
        FROM public."User" actor
        WHERE actor.id = current_setting('gotri.actor_id', true)
          AND (actor.role = 'coach' OR (NOT coach_only AND actor.role = 'atleta' AND actor.id = target_id AND EXISTS (
            SELECT 1
            FROM public."CoachAthlete" link
            JOIN public."User" coach ON coach.id = link."coachId" AND coach.role = 'coach'
            WHERE link."athleteId" = actor.id AND link.status = 'active' AND link."mayGeneratePlan"
              AND coach."blockedAt" IS NULL AND coach."archivedAt" IS NULL AND NOT coach."mustChangePassword"
          )))
    )
$$;
REVOKE ALL ON FUNCTION public.gotri_write_plan(text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gotri_write_plan(text, boolean) TO gotri_scoped_writer;
GRANT EXECUTE ON FUNCTION public.gotri_read_athlete(text) TO gotri_scoped_writer;

CREATE POLICY gotri_owned_plan_write_select ON public."TrainingPlan" FOR SELECT TO gotri_scoped_writer
    USING (public.gotri_write_plan("userId"));
CREATE POLICY gotri_owned_plan_insert ON public."TrainingPlan" FOR INSERT TO gotri_scoped_writer
    WITH CHECK (public.gotri_write_plan("userId"));
CREATE POLICY gotri_owned_plan_update ON public."TrainingPlan" FOR UPDATE TO gotri_scoped_writer
    USING (public.gotri_write_plan("userId")) WITH CHECK (public.gotri_write_plan("userId"));
CREATE POLICY gotri_owned_plan_delete ON public."TrainingPlan" FOR DELETE TO gotri_scoped_writer
    USING (public.gotri_write_plan("userId") AND NOT EXISTS (
        SELECT 1 FROM public."Workout" workout
        WHERE workout."planId" = "TrainingPlan".id AND (workout.completed OR workout."coachManaged")
    ));
CREATE POLICY gotri_owned_workout_write_select ON public."Workout" FOR SELECT TO gotri_scoped_writer
    USING (public.gotri_write_plan("userId"));
CREATE POLICY gotri_owned_workout_insert ON public."Workout" FOR INSERT TO gotri_scoped_writer
    WITH CHECK (public.gotri_write_plan("userId", "coachManaged") AND NOT completed AND (
        "planId" IS NULL OR EXISTS (
            SELECT 1 FROM public."TrainingPlan" plan WHERE plan.id = "Workout"."planId" AND plan."userId" = "Workout"."userId"
        )
    ));
CREATE POLICY gotri_owned_workout_update ON public."Workout" FOR UPDATE TO gotri_scoped_writer
    USING (public.gotri_write_plan("userId", "coachManaged") AND NOT completed)
    WITH CHECK (public.gotri_write_plan("userId", "coachManaged") AND NOT completed AND (
        "planId" IS NULL OR EXISTS (
            SELECT 1 FROM public."TrainingPlan" plan WHERE plan.id = "Workout"."planId" AND plan."userId" = "Workout"."userId"
        )
    ));
CREATE POLICY gotri_owned_workout_delete ON public."Workout" FOR DELETE TO gotri_scoped_writer
    USING (public.gotri_write_plan("userId", "coachManaged") AND NOT completed);
CREATE POLICY gotri_owned_profile_plan_update ON public."AthleteProfile" FOR UPDATE TO gotri_scoped_writer
    USING (public.gotri_write_plan("userId")) WITH CHECK (public.gotri_write_plan("userId"));
CREATE POLICY gotri_owned_profile_plan_select ON public."AthleteProfile" FOR SELECT TO gotri_scoped_writer
    USING (public.gotri_write_plan("userId"));

GRANT SELECT, INSERT, UPDATE, DELETE ON public."TrainingPlan", public."Workout" TO gotri_scoped_writer;
GRANT SELECT ("userId") ON public."AthleteProfile" TO gotri_scoped_writer;
GRANT UPDATE ("modality", "trainingGoal", "runStructure", "updatedAt") ON public."AthleteProfile" TO gotri_scoped_writer;
