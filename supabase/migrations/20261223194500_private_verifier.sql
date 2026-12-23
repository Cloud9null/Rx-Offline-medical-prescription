-- Public scans disclose neither the canonical prescription nor the bundled seal.
create or replace function public.verify_prescription(p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
 select jsonb_build_object(
   'found',true,'status',case when v.status='void' then 'void' else 'issued' end,
   'hash',v.seal->>'hash',
   'registered',coalesce(k.active and k.public_jwk->>'x'=v.seal->'publicJwk'->>'x'
     and k.public_jwk->>'y'=v.seal->'publicJwk'->>'y'
     and translate(rtrim(encode(sha256(convert_to(v.canonical_text,'UTF8')),'base64'),'='),'+/','-_')=v.seal->>'hash',false))
 from public.prescription_verifications v
 left join public.physician_keys k on k.user_id=v.user_id and k.fingerprint=v.seal->>'keyFingerprint'
 where v.token=p_token and length(p_token) between 24 and 128 limit 1;
$$;
revoke all on function public.verify_prescription(text) from public;
grant execute on function public.verify_prescription(text) to anon,authenticated;
