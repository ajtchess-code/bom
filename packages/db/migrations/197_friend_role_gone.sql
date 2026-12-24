-- The [FRIEND] role no longer exists on the server. Its prefix and role connections go too.
UPDATE role_connections c SET destination_role_ids=c.destination_role_ids-r.role_id
  FROM guild_prefix_rules r WHERE upper(r.prefix)='[FRIEND]' AND c.guild_id=r.guild_id AND jsonb_exists(c.destination_role_ids,r.role_id);
DELETE FROM role_connections c USING guild_prefix_rules r WHERE upper(r.prefix)='[FRIEND]' AND c.guild_id=r.guild_id AND c.source_role_id=r.role_id;
DELETE FROM guild_prefix_rules WHERE upper(prefix)='[FRIEND]';
