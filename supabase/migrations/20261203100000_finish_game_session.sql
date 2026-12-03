-- The move that ends a game and the game's result were two separate writes, so the result could be
-- lost, or stored for a player whose session had meanwhile been moved to an account by
-- transfer_guest_games. finish_game_session writes both in one transaction under the same players
-- row lock that transfer_guest_games takes first. Server-only, like the other game writes.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE FUNCTION public.finish_game_session(
  p_player_id uuid,
  p_session_id uuid,
  p_expected_nonce text,
  p_new_nonce text,
  p_guesses jsonb,
  p_last_guess timestamptz,
  p_result jsonb
)
RETURNS TABLE (attempts_count integer, id uuid, last_nonce text, status text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  -- Result columns other than the owner, the puzzle and the session, which come from the
  -- locked session row.
  v_result public.game_results := jsonb_populate_record(NULL::public.game_results, p_result);
  v_session public.game_sessions;
BEGIN
  IF v_result.status IS NULL OR v_result.status NOT IN ('won', 'lost') THEN
    RAISE EXCEPTION 'a finished game is won or lost' USING ERRCODE = '22023';
  END IF;

  -- A transfer of this player's games either ends before this call, and the session below no
  -- longer matches, or waits until both rows are written.
  PERFORM 1 FROM public.players p WHERE p.id = p_player_id FOR UPDATE;

  UPDATE public.game_sessions s
  SET attempts_count = v_result.attempts,
      guesses = p_guesses,
      last_guess = p_last_guess,
      last_nonce = p_new_nonce,
      status = v_result.status
  WHERE s.id = p_session_id
    AND s.player_id = p_player_id
    AND s.last_nonce = p_expected_nonce
    AND s.status = 'active'
  RETURNING s.* INTO v_session;

  -- No row: another move changed the session first, or it is not this player's active game.
  IF NOT FOUND THEN
    RETURN;
  END IF;

  INSERT INTO public.game_results (challenge_id, player_id, session_id, status, score, score_raw,
    attempts, time_seconds, scoring_version, is_ranked, ranked_reason)
  VALUES (v_session.challenge_id, v_session.player_id, v_session.id, v_result.status,
    v_result.score, v_result.score_raw, v_result.attempts, v_result.time_seconds,
    v_result.scoring_version, v_result.is_ranked, v_result.ranked_reason);

  RETURN QUERY SELECT v_session.attempts_count, v_session.id, v_session.last_nonce, v_session.status;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.finish_game_session(uuid, uuid, text, text, jsonb, timestamptz, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finish_game_session(uuid, uuid, text, text, jsonb, timestamptz, jsonb)
  TO service_role;
