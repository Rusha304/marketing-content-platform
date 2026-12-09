
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "ai_calls": {
                  Row: {
                    "cache_key": string | null,"cost_usd": number | null,"created_at": string,"error": string | null,"id": string,"input_tokens": number | null,"latency_ms": number | null,"model": string,"output": Json | null,"output_tokens": number | null,"provider": string,"status": string,"task": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "cache_key"?: string | null,"cost_usd"?: number | null,"created_at"?: string,"error"?: string | null,"id"?: string,"input_tokens"?: number | null,"latency_ms"?: number | null,"model": string,"output"?: Json | null,"output_tokens"?: number | null,"provider": string,"status": string,"task": string,"workspace_id": string
                  }
                  Update: {
                    "cache_key"?: string | null,"cost_usd"?: number | null,"created_at"?: string,"error"?: string | null,"id"?: string,"input_tokens"?: number | null,"latency_ms"?: number | null,"model"?: string,"output"?: Json | null,"output_tokens"?: number | null,"provider"?: string,"status"?: string,"task"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "ai_calls_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"analytics_syncs": {
                  Row: {
                    "cursor": NonNullable<Json>,"error_code": string | null,"item_count": number,"last_error": string | null,"last_synced_at": string | null,"social_account_id": string,"status": Database["public"]['Enums']["sync_status"],"unsupported_metrics": (string)[],"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "cursor"?: NonNullable<Json>,"error_code"?: string | null,"item_count"?: number,"last_error"?: string | null,"last_synced_at"?: string | null,"social_account_id": string,"status"?: Database["public"]['Enums']["sync_status"],"unsupported_metrics"?: (string)[],"updated_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "cursor"?: NonNullable<Json>,"error_code"?: string | null,"item_count"?: number,"last_error"?: string | null,"last_synced_at"?: string | null,"social_account_id"?: string,"status"?: Database["public"]['Enums']["sync_status"],"unsupported_metrics"?: (string)[],"updated_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "analytics_syncs_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "analytics_syncs_workspace_id_social_account_id_fkey"
      columns: ["workspace_id","social_account_id"]
isOneToOne: false
      referencedRelation: "social_accounts"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "analytics_syncs_workspace_id_social_account_id_fkey"
      columns: ["workspace_id","social_account_id"]
isOneToOne: false
      referencedRelation: "social_accounts_safe"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"approval_rules": {
                  Row: {
                    "approver_roles": (Database["public"]['Enums']["workspace_role"])[],"created_at": string,"created_by": string | null,"enabled": boolean,"id": string,"match": NonNullable<Json>,"name": string,"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "approver_roles"?: (Database["public"]['Enums']["workspace_role"])[],"created_at"?: string,"created_by"?: string | null,"enabled"?: boolean,"id"?: string,"match"?: NonNullable<Json>,"name": string,"updated_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "approver_roles"?: (Database["public"]['Enums']["workspace_role"])[],"created_at"?: string,"created_by"?: string | null,"enabled"?: boolean,"id"?: string,"match"?: NonNullable<Json>,"name"?: string,"updated_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "approval_rules_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"assets": {
                  Row: {
                    "bucket": string,"created_at": string,"cutout_path": string | null,"description": string | null,"description_edited": boolean,"focal_point": Json | null,"height": number | null,"id": string,"kind": Database["public"]['Enums']["asset_kind"],"mime": string | null,"size_bytes": number | null,"source_id": string | null,"storage_path": string,"tags": NonNullable<Json>,"width": number | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "bucket"?: string,"created_at"?: string,"cutout_path"?: string | null,"description"?: string | null,"description_edited"?: boolean,"focal_point"?: Json | null,"height"?: number | null,"id"?: string,"kind": Database["public"]['Enums']["asset_kind"],"mime"?: string | null,"size_bytes"?: number | null,"source_id"?: string | null,"storage_path": string,"tags"?: NonNullable<Json>,"width"?: number | null,"workspace_id": string
                  }
                  Update: {
                    "bucket"?: string,"created_at"?: string,"cutout_path"?: string | null,"description"?: string | null,"description_edited"?: boolean,"focal_point"?: Json | null,"height"?: number | null,"id"?: string,"kind"?: Database["public"]['Enums']["asset_kind"],"mime"?: string | null,"size_bytes"?: number | null,"source_id"?: string | null,"storage_path"?: string,"tags"?: NonNullable<Json>,"width"?: number | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "assets_source_id_fkey"
      columns: ["source_id"]
isOneToOne: false
      referencedRelation: "sources"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "assets_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"audit_log": {
                  Row: {
                    "action": string,"actor_id": string | null,"created_at": string,"data": NonNullable<Json>,"entity": string,"entity_id": string | null,"id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_id"?: string | null,"created_at"?: string,"data"?: NonNullable<Json>,"entity": string,"entity_id"?: string | null,"id"?: string,"workspace_id": string
                  }
                  Update: {
                    "action"?: string,"actor_id"?: string | null,"created_at"?: string,"data"?: NonNullable<Json>,"entity"?: string,"entity_id"?: string | null,"id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "audit_log_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"brand_kits": {
                  Row: {
                    "colors": NonNullable<Json>,"colors_saved": boolean,"created_at": string,"fonts": NonNullable<Json>,"id": string,"logo_source_id": string | null,"updated_at": string,"updated_by": string | null,"voice_notes": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "colors": NonNullable<Json>,"colors_saved"?: boolean,"created_at"?: string,"fonts": NonNullable<Json>,"id"?: string,"logo_source_id"?: string | null,"updated_at"?: string,"updated_by"?: string | null,"voice_notes"?: string,"workspace_id": string
                  }
                  Update: {
                    "colors"?: NonNullable<Json>,"colors_saved"?: boolean,"created_at"?: string,"fonts"?: NonNullable<Json>,"id"?: string,"logo_source_id"?: string | null,"updated_at"?: string,"updated_by"?: string | null,"voice_notes"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "brand_kits_logo_fkey"
      columns: ["workspace_id","logo_source_id"]
isOneToOne: false
      referencedRelation: "sources"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "brand_kits_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: true
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"brand_suggestions": {
                  Row: {
                    "created_at": string,"suggestion": NonNullable<Json>,"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"suggestion": NonNullable<Json>,"updated_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"suggestion"?: NonNullable<Json>,"updated_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "brand_suggestions_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: true
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"briefs": {
                  Row: {
                    "campaign_id": string,"content": NonNullable<Json>,"created_at": string,"id": string,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "campaign_id": string,"content": NonNullable<Json>,"created_at"?: string,"id"?: string,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "campaign_id"?: string,"content"?: NonNullable<Json>,"created_at"?: string,"id"?: string,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "briefs_workspace_id_campaign_id_fkey"
      columns: ["workspace_id","campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "briefs_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"campaign_language_notes": {
                  Row: {
                    "campaign_id": string,"created_at": string,"formality": Database["public"]['Enums']["formality_level"],"id": string,"language": string,"notes": NonNullable<Json>,"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "campaign_id": string,"created_at"?: string,"formality": Database["public"]['Enums']["formality_level"],"id"?: string,"language": string,"notes"?: NonNullable<Json>,"updated_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "campaign_id"?: string,"created_at"?: string,"formality"?: Database["public"]['Enums']["formality_level"],"id"?: string,"language"?: string,"notes"?: NonNullable<Json>,"updated_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "campaign_language_notes_workspace_id_campaign_id_fkey"
      columns: ["workspace_id","campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "campaign_language_notes_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"campaign_sources": {
                  Row: {
                    "campaign_id": string,"source_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "campaign_id": string,"source_id": string,"workspace_id": string
                  }
                  Update: {
                    "campaign_id"?: string,"source_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "campaign_sources_workspace_id_campaign_id_fkey"
      columns: ["workspace_id","campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "campaign_sources_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "campaign_sources_workspace_id_source_id_fkey"
      columns: ["workspace_id","source_id"]
isOneToOne: false
      referencedRelation: "sources"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"campaign_suggestions": {
                  Row: {
                    "created_at": string,"created_by": string | null,"id": string,"result": NonNullable<Json>,"source_ids": (string)[],"status": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"id"?: string,"result"?: NonNullable<Json>,"source_ids": (string)[],"status"?: string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"id"?: string,"result"?: NonNullable<Json>,"source_ids"?: (string)[],"status"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "campaign_suggestions_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"campaigns": {
                  Row: {
                    "adjusting": string | null,"audience": string,"channels": (Database["public"]['Enums']["channel"])[],"chosen_option": number | null,"content_type": Database["public"]['Enums']["content_type"] | null,"context": NonNullable<Json>,"created_at": string,"created_by": string | null,"desired_action": Database["public"]['Enums']["desired_action"],"error_code": string | null,"error_params": NonNullable<Json>,"excluded_attributes": (string)[],"excluded_fact_ids": (string)[],"experiment_arm_id": string | null,"id": string,"key_message": string | null,"languages": (string)[],"name": string,"objective": Database["public"]['Enums']["campaign_objective"],"objective_details": string | null,"options": Json | null,"pause_after_writing": boolean,"recommendation_id": string | null,"stage": string | null,"status": Database["public"]['Enums']["campaign_status"],"target_url": string | null,"tone": Database["public"]['Enums']["content_tone"] | null,"updated_at": string,"workspace_id": string,"written_released_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "adjusting"?: string | null,"audience": string,"channels": (Database["public"]['Enums']["channel"])[],"chosen_option"?: number | null,"content_type"?: Database["public"]['Enums']["content_type"] | null,"context"?: NonNullable<Json>,"created_at"?: string,"created_by"?: string | null,"desired_action": Database["public"]['Enums']["desired_action"],"error_code"?: string | null,"error_params"?: NonNullable<Json>,"excluded_attributes"?: (string)[],"excluded_fact_ids"?: (string)[],"experiment_arm_id"?: string | null,"id"?: string,"key_message"?: string | null,"languages": (string)[],"name": string,"objective": Database["public"]['Enums']["campaign_objective"],"objective_details"?: string | null,"options"?: Json | null,"pause_after_writing"?: boolean,"recommendation_id"?: string | null,"stage"?: string | null,"status"?: Database["public"]['Enums']["campaign_status"],"target_url"?: string | null,"tone"?: Database["public"]['Enums']["content_tone"] | null,"updated_at"?: string,"workspace_id": string,"written_released_at"?: string | null
                  }
                  Update: {
                    "adjusting"?: string | null,"audience"?: string,"channels"?: (Database["public"]['Enums']["channel"])[],"chosen_option"?: number | null,"content_type"?: Database["public"]['Enums']["content_type"] | null,"context"?: NonNullable<Json>,"created_at"?: string,"created_by"?: string | null,"desired_action"?: Database["public"]['Enums']["desired_action"],"error_code"?: string | null,"error_params"?: NonNullable<Json>,"excluded_attributes"?: (string)[],"excluded_fact_ids"?: (string)[],"experiment_arm_id"?: string | null,"id"?: string,"key_message"?: string | null,"languages"?: (string)[],"name"?: string,"objective"?: Database["public"]['Enums']["campaign_objective"],"objective_details"?: string | null,"options"?: Json | null,"pause_after_writing"?: boolean,"recommendation_id"?: string | null,"stage"?: string | null,"status"?: Database["public"]['Enums']["campaign_status"],"target_url"?: string | null,"tone"?: Database["public"]['Enums']["content_tone"] | null,"updated_at"?: string,"workspace_id"?: string,"written_released_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "campaigns_experiment_arm_fkey"
      columns: ["workspace_id","experiment_arm_id"]
isOneToOne: false
      referencedRelation: "experiment_arms"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "campaigns_recommendation_fkey"
      columns: ["workspace_id","recommendation_id"]
isOneToOne: false
      referencedRelation: "recommendations"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "campaigns_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"content_items": {
                  Row: {
                    "campaign_id": string | null,"caption": string,"classified_at": string | null,"content_type": Database["public"]['Enums']["content_type"] | null,"content_type_confidence": number | null,"content_type_source": Database["public"]['Enums']["label_source"] | null,"created_at": string,"duration_sec": number | null,"external_id": string,"id": string,"language": string | null,"language_source": Database["public"]['Enums']["label_source"] | null,"latest_avg_watch_sec": number | null,"latest_comments": number | null,"latest_likes": number | null,"latest_reach": number | null,"latest_saves": number | null,"latest_shares": number | null,"latest_views": number | null,"latest_watch_time_sec": number | null,"media_kind": Database["public"]['Enums']["media_kind"],"metrics_at": string | null,"origin": Database["public"]['Enums']["content_origin"],"permalink": string | null,"post_variant_id": string | null,"provider": Database["public"]['Enums']["channel"],"published_at": string,"scheduled_post_id": string | null,"social_account_id": string,"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "campaign_id"?: string | null,"caption"?: string,"classified_at"?: string | null,"content_type"?: Database["public"]['Enums']["content_type"] | null,"content_type_confidence"?: number | null,"content_type_source"?: Database["public"]['Enums']["label_source"] | null,"created_at"?: string,"duration_sec"?: number | null,"external_id": string,"id"?: string,"language"?: string | null,"language_source"?: Database["public"]['Enums']["label_source"] | null,"latest_avg_watch_sec"?: number | null,"latest_comments"?: number | null,"latest_likes"?: number | null,"latest_reach"?: number | null,"latest_saves"?: number | null,"latest_shares"?: number | null,"latest_views"?: number | null,"latest_watch_time_sec"?: number | null,"media_kind": Database["public"]['Enums']["media_kind"],"metrics_at"?: string | null,"origin": Database["public"]['Enums']["content_origin"],"permalink"?: string | null,"post_variant_id"?: string | null,"provider": Database["public"]['Enums']["channel"],"published_at": string,"scheduled_post_id"?: string | null,"social_account_id": string,"updated_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "campaign_id"?: string | null,"caption"?: string,"classified_at"?: string | null,"content_type"?: Database["public"]['Enums']["content_type"] | null,"content_type_confidence"?: number | null,"content_type_source"?: Database["public"]['Enums']["label_source"] | null,"created_at"?: string,"duration_sec"?: number | null,"external_id"?: string,"id"?: string,"language"?: string | null,"language_source"?: Database["public"]['Enums']["label_source"] | null,"latest_avg_watch_sec"?: number | null,"latest_comments"?: number | null,"latest_likes"?: number | null,"latest_reach"?: number | null,"latest_saves"?: number | null,"latest_shares"?: number | null,"latest_views"?: number | null,"latest_watch_time_sec"?: number | null,"media_kind"?: Database["public"]['Enums']["media_kind"],"metrics_at"?: string | null,"origin"?: Database["public"]['Enums']["content_origin"],"permalink"?: string | null,"post_variant_id"?: string | null,"provider"?: Database["public"]['Enums']["channel"],"published_at"?: string,"scheduled_post_id"?: string | null,"social_account_id"?: string,"updated_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "content_items_campaign_id_fkey"
      columns: ["campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "content_items_post_variant_id_fkey"
      columns: ["post_variant_id"]
isOneToOne: false
      referencedRelation: "post_variants"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "content_items_scheduled_post_id_fkey"
      columns: ["scheduled_post_id"]
isOneToOne: false
      referencedRelation: "scheduled_posts"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "content_items_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "content_items_workspace_id_social_account_id_fkey"
      columns: ["workspace_id","social_account_id"]
isOneToOne: false
      referencedRelation: "social_accounts"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "content_items_workspace_id_social_account_id_fkey"
      columns: ["workspace_id","social_account_id"]
isOneToOne: false
      referencedRelation: "social_accounts_safe"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"demo_identities": {
                  Row: {
                    "created_at": string,"disabled": boolean,"email": string,"hosted_domain": string | null,"name": string,"provider": string,"tenant": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"disabled"?: boolean,"email": string,"hosted_domain"?: string | null,"name": string,"provider": string,"tenant"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"disabled"?: boolean,"email"?: string,"hosted_domain"?: string | null,"name"?: string,"provider"?: string,"tenant"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"designs": {
                  Row: {
                    "created_at": string,"fingerprint": string | null,"id": string,"post_variant_id": string,"revision": number,"scene": NonNullable<Json>,"template_key": string,"updated_at": string,"updated_by": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"fingerprint"?: string | null,"id"?: string,"post_variant_id": string,"revision"?: number,"scene": NonNullable<Json>,"template_key": string,"updated_at"?: string,"updated_by"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"fingerprint"?: string | null,"id"?: string,"post_variant_id"?: string,"revision"?: number,"scene"?: NonNullable<Json>,"template_key"?: string,"updated_at"?: string,"updated_by"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "designs_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "designs_workspace_id_post_variant_id_fkey"
      columns: ["workspace_id","post_variant_id"]
isOneToOne: false
      referencedRelation: "post_variants"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"experiment_arms": {
                  Row: {
                    "campaign_id": string | null,"content_type": Database["public"]['Enums']["content_type"],"experiment_id": string,"id": string,"position": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "campaign_id"?: string | null,"content_type": Database["public"]['Enums']["content_type"],"experiment_id": string,"id"?: string,"position": number,"workspace_id": string
                  }
                  Update: {
                    "campaign_id"?: string | null,"content_type"?: Database["public"]['Enums']["content_type"],"experiment_id"?: string,"id"?: string,"position"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "experiment_arms_campaign_id_fkey"
      columns: ["campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "experiment_arms_workspace_id_experiment_id_fkey"
      columns: ["workspace_id","experiment_id"]
isOneToOne: false
      referencedRelation: "experiments"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "experiment_arms_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"experiments": {
                  Row: {
                    "created_at": string,"created_by": string | null,"id": string,"name": string,"status": Database["public"]['Enums']["experiment_status"],"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"id"?: string,"name": string,"status"?: Database["public"]['Enums']["experiment_status"],"updated_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"id"?: string,"name"?: string,"status"?: Database["public"]['Enums']["experiment_status"],"updated_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "experiments_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"fact_conflicts": {
                  Row: {
                    "attribute": Database["public"]['Enums']["fact_attribute"],"chosen_fact_id": string | null,"created_at": string,"id": string,"members": (string)[],"resolved_at": string | null,"resolved_by": string | null,"status": Database["public"]['Enums']["fact_conflict_status"],"subject": string,"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attribute": Database["public"]['Enums']["fact_attribute"],"chosen_fact_id"?: string | null,"created_at"?: string,"id"?: string,"members"?: (string)[],"resolved_at"?: string | null,"resolved_by"?: string | null,"status"?: Database["public"]['Enums']["fact_conflict_status"],"subject": string,"updated_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "attribute"?: Database["public"]['Enums']["fact_attribute"],"chosen_fact_id"?: string | null,"created_at"?: string,"id"?: string,"members"?: (string)[],"resolved_at"?: string | null,"resolved_by"?: string | null,"status"?: Database["public"]['Enums']["fact_conflict_status"],"subject"?: string,"updated_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "fact_conflicts_chosen_fkey"
      columns: ["chosen_fact_id"]
isOneToOne: false
      referencedRelation: "facts"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "fact_conflicts_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"facts": {
                  Row: {
                    "attribute": Database["public"]['Enums']["fact_attribute"],"campaign_id": string | null,"check_status": Database["public"]['Enums']["fact_check_status"],"checks": NonNullable<Json>,"chunk_id": string | null,"confidence": number,"conflict_id": string | null,"created_at": string,"created_by": string | null,"currency": string | null,"edited": boolean,"extracted_subject": string | null,"extracted_value_text": string | null,"id": string,"needs_person": boolean | null,"page": number | null,"source_id": string | null,"states_money_or_date": boolean,"status": Database["public"]['Enums']["fact_status"],"subject": string,"updated_at": string,"updated_by": string | null,"value_date": string | null,"value_number": number | null,"value_text": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attribute": Database["public"]['Enums']["fact_attribute"],"campaign_id"?: string | null,"check_status"?: Database["public"]['Enums']["fact_check_status"],"checks"?: NonNullable<Json>,"chunk_id"?: string | null,"confidence"?: number,"conflict_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"currency"?: string | null,"edited"?: boolean,"extracted_subject"?: string | null,"extracted_value_text"?: string | null,"id"?: string,"needs_person"?: never,"page"?: number | null,"source_id"?: string | null,"states_money_or_date"?: boolean,"status"?: Database["public"]['Enums']["fact_status"],"subject": string,"updated_at"?: string,"updated_by"?: string | null,"value_date"?: string | null,"value_number"?: number | null,"value_text": string,"workspace_id": string
                  }
                  Update: {
                    "attribute"?: Database["public"]['Enums']["fact_attribute"],"campaign_id"?: string | null,"check_status"?: Database["public"]['Enums']["fact_check_status"],"checks"?: NonNullable<Json>,"chunk_id"?: string | null,"confidence"?: number,"conflict_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"currency"?: string | null,"edited"?: boolean,"extracted_subject"?: string | null,"extracted_value_text"?: string | null,"id"?: string,"needs_person"?: never,"page"?: number | null,"source_id"?: string | null,"states_money_or_date"?: boolean,"status"?: Database["public"]['Enums']["fact_status"],"subject"?: string,"updated_at"?: string,"updated_by"?: string | null,"value_date"?: string | null,"value_number"?: number | null,"value_text"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "facts_campaign_fkey"
      columns: ["campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "facts_chunk_id_fkey"
      columns: ["chunk_id"]
isOneToOne: false
      referencedRelation: "source_chunks"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "facts_conflict_fkey"
      columns: ["workspace_id","conflict_id"]
isOneToOne: false
      referencedRelation: "fact_conflicts"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "facts_source_id_fkey"
      columns: ["source_id"]
isOneToOne: false
      referencedRelation: "sources"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "facts_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"flags": {
                  Row: {
                    "campaign_id": string,"created_at": string,"detail": NonNullable<Json>,"field": string,"id": string,"kind": Database["public"]['Enums']["flag_kind"],"post_variant_id": string,"resolution_value": string | null,"resolved_at": string | null,"resolved_by": string | null,"status": Database["public"]['Enums']["flag_status"],"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "campaign_id": string,"created_at"?: string,"detail"?: NonNullable<Json>,"field": string,"id"?: string,"kind": Database["public"]['Enums']["flag_kind"],"post_variant_id": string,"resolution_value"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"status"?: Database["public"]['Enums']["flag_status"],"workspace_id": string
                  }
                  Update: {
                    "campaign_id"?: string,"created_at"?: string,"detail"?: NonNullable<Json>,"field"?: string,"id"?: string,"kind"?: Database["public"]['Enums']["flag_kind"],"post_variant_id"?: string,"resolution_value"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"status"?: Database["public"]['Enums']["flag_status"],"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "flags_workspace_id_campaign_id_fkey"
      columns: ["workspace_id","campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "flags_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "flags_workspace_id_post_variant_id_fkey"
      columns: ["workspace_id","post_variant_id"]
isOneToOne: false
      referencedRelation: "post_variants"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"jobs": {
                  Row: {
                    "attempts": number,"created_at": string,"dedupe_key": string | null,"finished_at": string | null,"id": string,"last_error": string | null,"locked_at": string | null,"max_attempts": number,"payload": NonNullable<Json>,"rerun": boolean,"run_at": string,"status": Database["public"]['Enums']["job_status"],"type": Database["public"]['Enums']["job_type"],"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"created_at"?: string,"dedupe_key"?: string | null,"finished_at"?: string | null,"id"?: string,"last_error"?: string | null,"locked_at"?: string | null,"max_attempts"?: number,"payload"?: NonNullable<Json>,"rerun"?: boolean,"run_at"?: string,"status"?: Database["public"]['Enums']["job_status"],"type": Database["public"]['Enums']["job_type"],"updated_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "attempts"?: number,"created_at"?: string,"dedupe_key"?: string | null,"finished_at"?: string | null,"id"?: string,"last_error"?: string | null,"locked_at"?: string | null,"max_attempts"?: number,"payload"?: NonNullable<Json>,"rerun"?: boolean,"run_at"?: string,"status"?: Database["public"]['Enums']["job_status"],"type"?: Database["public"]['Enums']["job_type"],"updated_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "jobs_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"meta_revocations": {
                  Row: {
                    "id": number,"kind": string,"processed_at": string | null,"received_at": string,"signed_request": string
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: never,"kind"?: string,"processed_at"?: string | null,"received_at"?: string,"signed_request": string
                  }
                  Update: {
                    "id"?: never,"kind"?: string,"processed_at"?: string | null,"received_at"?: string,"signed_request"?: string
                  }
                  Relationships: [
                    
                  ]
                },"metric_snapshots": {
                  Row: {
                    "avg_watch_sec": number | null,"captured_at": string,"comments": number | null,"content_item_id": string,"day": string,"likes": number | null,"raw": Json | null,"reach": number | null,"saves": number | null,"shares": number | null,"views": number | null,"watch_time_sec": number | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "avg_watch_sec"?: number | null,"captured_at"?: string,"comments"?: number | null,"content_item_id": string,"day": string,"likes"?: number | null,"raw"?: Json | null,"reach"?: number | null,"saves"?: number | null,"shares"?: number | null,"views"?: number | null,"watch_time_sec"?: number | null,"workspace_id": string
                  }
                  Update: {
                    "avg_watch_sec"?: number | null,"captured_at"?: string,"comments"?: number | null,"content_item_id"?: string,"day"?: string,"likes"?: number | null,"raw"?: Json | null,"reach"?: number | null,"saves"?: number | null,"shares"?: number | null,"views"?: number | null,"watch_time_sec"?: number | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "metric_snapshots_workspace_id_content_item_id_fkey"
      columns: ["workspace_id","content_item_id"]
isOneToOne: false
      referencedRelation: "content_items"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "metric_snapshots_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"notifications": {
                  Row: {
                    "actor_id": string | null,"campaign_id": string | null,"created_at": string,"id": string,"kind": Database["public"]['Enums']["notification_kind"],"post_variant_id": string | null,"read_at": string | null,"security_event_id": string | null,"user_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string | null,"campaign_id"?: string | null,"created_at"?: string,"id"?: string,"kind": Database["public"]['Enums']["notification_kind"],"post_variant_id"?: string | null,"read_at"?: string | null,"security_event_id"?: string | null,"user_id": string,"workspace_id": string
                  }
                  Update: {
                    "actor_id"?: string | null,"campaign_id"?: string | null,"created_at"?: string,"id"?: string,"kind"?: Database["public"]['Enums']["notification_kind"],"post_variant_id"?: string | null,"read_at"?: string | null,"security_event_id"?: string | null,"user_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "notifications_security_event_id_fkey"
      columns: ["security_event_id"]
isOneToOne: false
      referencedRelation: "security_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notifications_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notifications_workspace_id_post_variant_id_fkey"
      columns: ["workspace_id","post_variant_id"]
isOneToOne: false
      referencedRelation: "post_variants"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"post_variants": {
                  Row: {
                    "alt_text": string | null,"approved_at": string | null,"approved_by": string | null,"approved_version_id": string | null,"asset_id": string | null,"busy": boolean,"campaign_id": string,"caption": string,"channel": Database["public"]['Enums']["channel"],"checked_at": string | null,"claims": NonNullable<Json>,"classified_type": Database["public"]['Enums']["content_type"] | null,"concept": NonNullable<Json>,"content_type": Database["public"]['Enums']["content_type"] | null,"content_type_confidence": number | null,"content_type_source": Database["public"]['Enums']["label_source"] | null,"created_at": string,"cta": string,"error_code": string | null,"format": Database["public"]['Enums']["post_format"],"hashtags": (string)[],"headline": string,"id": string,"image_text": NonNullable<Json>,"language": string,"layout_key": string | null,"link": string | null,"preview_claimed_until": string | null,"preview_token": string | null,"revealed_at": string | null,"review": NonNullable<Json>,"review_round": number,"review_state": string,"reviewer_id": string | null,"shortened": boolean,"signals": (string)[],"slides": NonNullable<Json>,"statement_rounds": number,"statements_checked_at": string | null,"status": Database["public"]['Enums']["post_status"],"submitted_at": string | null,"submitted_by": string | null,"template_key": string | null,"updated_at": string,"waiting_for_model": boolean,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "alt_text"?: string | null,"approved_at"?: string | null,"approved_by"?: string | null,"approved_version_id"?: string | null,"asset_id"?: string | null,"busy"?: boolean,"campaign_id": string,"caption"?: string,"channel": Database["public"]['Enums']["channel"],"checked_at"?: string | null,"claims"?: NonNullable<Json>,"classified_type"?: Database["public"]['Enums']["content_type"] | null,"concept"?: NonNullable<Json>,"content_type"?: Database["public"]['Enums']["content_type"] | null,"content_type_confidence"?: number | null,"content_type_source"?: Database["public"]['Enums']["label_source"] | null,"created_at"?: string,"cta"?: string,"error_code"?: string | null,"format"?: Database["public"]['Enums']["post_format"],"hashtags"?: (string)[],"headline"?: string,"id"?: string,"image_text"?: NonNullable<Json>,"language": string,"layout_key"?: string | null,"link"?: string | null,"preview_claimed_until"?: string | null,"preview_token"?: string | null,"revealed_at"?: string | null,"review"?: NonNullable<Json>,"review_round"?: number,"review_state"?: string,"reviewer_id"?: string | null,"shortened"?: boolean,"signals"?: (string)[],"slides"?: NonNullable<Json>,"statement_rounds"?: number,"statements_checked_at"?: string | null,"status"?: Database["public"]['Enums']["post_status"],"submitted_at"?: string | null,"submitted_by"?: string | null,"template_key"?: string | null,"updated_at"?: string,"waiting_for_model"?: boolean,"workspace_id": string
                  }
                  Update: {
                    "alt_text"?: string | null,"approved_at"?: string | null,"approved_by"?: string | null,"approved_version_id"?: string | null,"asset_id"?: string | null,"busy"?: boolean,"campaign_id"?: string,"caption"?: string,"channel"?: Database["public"]['Enums']["channel"],"checked_at"?: string | null,"claims"?: NonNullable<Json>,"classified_type"?: Database["public"]['Enums']["content_type"] | null,"concept"?: NonNullable<Json>,"content_type"?: Database["public"]['Enums']["content_type"] | null,"content_type_confidence"?: number | null,"content_type_source"?: Database["public"]['Enums']["label_source"] | null,"created_at"?: string,"cta"?: string,"error_code"?: string | null,"format"?: Database["public"]['Enums']["post_format"],"hashtags"?: (string)[],"headline"?: string,"id"?: string,"image_text"?: NonNullable<Json>,"language"?: string,"layout_key"?: string | null,"link"?: string | null,"preview_claimed_until"?: string | null,"preview_token"?: string | null,"revealed_at"?: string | null,"review"?: NonNullable<Json>,"review_round"?: number,"review_state"?: string,"reviewer_id"?: string | null,"shortened"?: boolean,"signals"?: (string)[],"slides"?: NonNullable<Json>,"statement_rounds"?: number,"statements_checked_at"?: string | null,"status"?: Database["public"]['Enums']["post_status"],"submitted_at"?: string | null,"submitted_by"?: string | null,"template_key"?: string | null,"updated_at"?: string,"waiting_for_model"?: boolean,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "post_variants_approved_version_fkey"
      columns: ["approved_version_id"]
isOneToOne: false
      referencedRelation: "post_versions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "post_variants_asset_id_fkey"
      columns: ["asset_id"]
isOneToOne: false
      referencedRelation: "assets"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "post_variants_workspace_id_campaign_id_fkey"
      columns: ["workspace_id","campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "post_variants_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"post_versions": {
                  Row: {
                    "content_hash": string,"created_at": string,"created_by": string | null,"id": string,"post_variant_id": string,"snapshot": NonNullable<Json>,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "content_hash": string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"post_variant_id": string,"snapshot": NonNullable<Json>,"version": number,"workspace_id": string
                  }
                  Update: {
                    "content_hash"?: string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"post_variant_id"?: string,"snapshot"?: NonNullable<Json>,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "post_versions_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "post_versions_workspace_id_post_variant_id_fkey"
      columns: ["workspace_id","post_variant_id"]
isOneToOne: false
      referencedRelation: "post_variants"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"rate_limits": {
                  Row: {
                    "action": string,"count": number,"user_id": string,"window_start": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"count"?: number,"user_id": string,"window_start": string
                  }
                  Update: {
                    "action"?: string,"count"?: number,"user_id"?: string,"window_start"?: string
                  }
                  Relationships: [
                    
                  ]
                },"recommendations": {
                  Row: {
                    "actual": Json | null,"computed_at": string,"created_at": string,"dimension": string,"evidence": NonNullable<Json>,"id": string,"key": string,"kind": Database["public"]['Enums']["recommendation_kind"],"metric": string,"phrased_by": string,"phrasing": NonNullable<Json>,"status": string,"updated_at": string,"value": NonNullable<Json>,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actual"?: Json | null,"computed_at"?: string,"created_at"?: string,"dimension": string,"evidence": NonNullable<Json>,"id"?: string,"key": string,"kind": Database["public"]['Enums']["recommendation_kind"],"metric": string,"phrased_by"?: string,"phrasing"?: NonNullable<Json>,"status"?: string,"updated_at"?: string,"value": NonNullable<Json>,"workspace_id": string
                  }
                  Update: {
                    "actual"?: Json | null,"computed_at"?: string,"created_at"?: string,"dimension"?: string,"evidence"?: NonNullable<Json>,"id"?: string,"key"?: string,"kind"?: Database["public"]['Enums']["recommendation_kind"],"metric"?: string,"phrased_by"?: string,"phrasing"?: NonNullable<Json>,"status"?: string,"updated_at"?: string,"value"?: NonNullable<Json>,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "recommendations_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"rendered_assets": {
                  Row: {
                    "channel": Database["public"]['Enums']["channel"],"created_at": string,"height": number,"id": string,"post_version_id": string,"ratio": string,"slide_index": number,"storage_path": string,"width": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "channel": Database["public"]['Enums']["channel"],"created_at"?: string,"height": number,"id"?: string,"post_version_id": string,"ratio": string,"slide_index": number,"storage_path": string,"width": number,"workspace_id": string
                  }
                  Update: {
                    "channel"?: Database["public"]['Enums']["channel"],"created_at"?: string,"height"?: number,"id"?: string,"post_version_id"?: string,"ratio"?: string,"slide_index"?: number,"storage_path"?: string,"width"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "rendered_assets_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "rendered_assets_workspace_id_post_version_id_fkey"
      columns: ["workspace_id","post_version_id"]
isOneToOne: false
      referencedRelation: "post_versions"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"review_comments": {
                  Row: {
                    "author_id": string | null,"body": string,"created_at": string,"id": string,"post_variant_id": string,"resolved": boolean,"resolved_at": string | null,"resolved_by": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id"?: string | null,"body": string,"created_at"?: string,"id"?: string,"post_variant_id": string,"resolved"?: boolean,"resolved_at"?: string | null,"resolved_by"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "author_id"?: string | null,"body"?: string,"created_at"?: string,"id"?: string,"post_variant_id"?: string,"resolved"?: boolean,"resolved_at"?: string | null,"resolved_by"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "review_comments_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "review_comments_workspace_id_post_variant_id_fkey"
      columns: ["workspace_id","post_variant_id"]
isOneToOne: false
      referencedRelation: "post_variants"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"scheduled_posts": {
                  Row: {
                    "ai_generated": boolean,"attempts": number,"created_at": string,"created_by": string | null,"error_code": string | null,"external_post_id": string | null,"id": string,"idempotency_key": string,"last_error": string | null,"permalink": string | null,"post_variant_id": string,"post_version_id": string,"provider_state": NonNullable<Json>,"published_at": string | null,"scheduled_at": string,"social_account_id": string,"status": Database["public"]['Enums']["schedule_status"],"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "ai_generated"?: boolean,"attempts"?: number,"created_at"?: string,"created_by"?: string | null,"error_code"?: string | null,"external_post_id"?: string | null,"id"?: string,"idempotency_key": string,"last_error"?: string | null,"permalink"?: string | null,"post_variant_id": string,"post_version_id": string,"provider_state"?: NonNullable<Json>,"published_at"?: string | null,"scheduled_at": string,"social_account_id": string,"status"?: Database["public"]['Enums']["schedule_status"],"updated_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "ai_generated"?: boolean,"attempts"?: number,"created_at"?: string,"created_by"?: string | null,"error_code"?: string | null,"external_post_id"?: string | null,"id"?: string,"idempotency_key"?: string,"last_error"?: string | null,"permalink"?: string | null,"post_variant_id"?: string,"post_version_id"?: string,"provider_state"?: NonNullable<Json>,"published_at"?: string | null,"scheduled_at"?: string,"social_account_id"?: string,"status"?: Database["public"]['Enums']["schedule_status"],"updated_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "scheduled_posts_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scheduled_posts_workspace_id_post_variant_id_fkey"
      columns: ["workspace_id","post_variant_id"]
isOneToOne: false
      referencedRelation: "post_variants"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "scheduled_posts_workspace_id_post_version_id_fkey"
      columns: ["workspace_id","post_version_id"]
isOneToOne: false
      referencedRelation: "post_versions"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "scheduled_posts_workspace_id_social_account_id_fkey"
      columns: ["workspace_id","social_account_id"]
isOneToOne: false
      referencedRelation: "social_accounts"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "scheduled_posts_workspace_id_social_account_id_fkey"
      columns: ["workspace_id","social_account_id"]
isOneToOne: false
      referencedRelation: "social_accounts_safe"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"security_events": {
                  Row: {
                    "acknowledged_at": string | null,"acknowledged_by": string | null,"action": string,"actor_id": string | null,"alerted_at": string | null,"count": number,"data": NonNullable<Json>,"entity_id": string | null,"entity_type": string | null,"first_seen": string,"id": string,"kind": Database["public"]['Enums']["security_event_kind"],"last_seen": string,"minute": string,"reason": string,"severity": Database["public"]['Enums']["security_severity"],"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "acknowledged_at"?: string | null,"acknowledged_by"?: string | null,"action": string,"actor_id"?: string | null,"alerted_at"?: string | null,"count"?: number,"data"?: NonNullable<Json>,"entity_id"?: string | null,"entity_type"?: string | null,"first_seen"?: string,"id"?: string,"kind": Database["public"]['Enums']["security_event_kind"],"last_seen"?: string,"minute"?: string,"reason": string,"severity": Database["public"]['Enums']["security_severity"],"workspace_id": string
                  }
                  Update: {
                    "acknowledged_at"?: string | null,"acknowledged_by"?: string | null,"action"?: string,"actor_id"?: string | null,"alerted_at"?: string | null,"count"?: number,"data"?: NonNullable<Json>,"entity_id"?: string | null,"entity_type"?: string | null,"first_seen"?: string,"id"?: string,"kind"?: Database["public"]['Enums']["security_event_kind"],"last_seen"?: string,"minute"?: string,"reason"?: string,"severity"?: Database["public"]['Enums']["security_severity"],"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "security_events_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"session_logins": {
                  Row: {
                    "demo": boolean,"email": string | null,"hosted_domain": string | null,"idp_checked_at": string | null,"idp_error": string | null,"idp_revoked_at": string | null,"provider": string,"refresh_enc": string | null,"session_id": string,"signed_in_at": string,"tenant": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "demo"?: boolean,"email"?: string | null,"hosted_domain"?: string | null,"idp_checked_at"?: string | null,"idp_error"?: string | null,"idp_revoked_at"?: string | null,"provider": string,"refresh_enc"?: string | null,"session_id": string,"signed_in_at"?: string,"tenant"?: string | null,"user_id": string
                  }
                  Update: {
                    "demo"?: boolean,"email"?: string | null,"hosted_domain"?: string | null,"idp_checked_at"?: string | null,"idp_error"?: string | null,"idp_revoked_at"?: string | null,"provider"?: string,"refresh_enc"?: string | null,"session_id"?: string,"signed_in_at"?: string,"tenant"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"social_accounts": {
                  Row: {
                    "access_token_enc": string | null,"connected_by": string | null,"created_at": string,"display_name": string,"expires_at": string | null,"external_id": string,"handle": string | null,"id": string,"meta": NonNullable<Json>,"provider": Database["public"]['Enums']["channel"],"refresh_expires_at": string | null,"refresh_token_enc": string | null,"scopes": (string)[],"status": Database["public"]['Enums']["account_status"],"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "access_token_enc"?: string | null,"connected_by"?: string | null,"created_at"?: string,"display_name"?: string,"expires_at"?: string | null,"external_id": string,"handle"?: string | null,"id"?: string,"meta"?: NonNullable<Json>,"provider": Database["public"]['Enums']["channel"],"refresh_expires_at"?: string | null,"refresh_token_enc"?: string | null,"scopes"?: (string)[],"status"?: Database["public"]['Enums']["account_status"],"updated_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "access_token_enc"?: string | null,"connected_by"?: string | null,"created_at"?: string,"display_name"?: string,"expires_at"?: string | null,"external_id"?: string,"handle"?: string | null,"id"?: string,"meta"?: NonNullable<Json>,"provider"?: Database["public"]['Enums']["channel"],"refresh_expires_at"?: string | null,"refresh_token_enc"?: string | null,"scopes"?: (string)[],"status"?: Database["public"]['Enums']["account_status"],"updated_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "social_accounts_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"source_chunks": {
                  Row: {
                    "content": string,"created_at": string,"embedding": string | null,"id": string,"injection_score": number,"ordinal": number,"page": number | null,"quarantined": boolean,"source_id": string,"token_estimate": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "content": string,"created_at"?: string,"embedding"?: string | null,"id"?: string,"injection_score"?: number,"ordinal": number,"page"?: number | null,"quarantined"?: boolean,"source_id": string,"token_estimate"?: number,"workspace_id": string
                  }
                  Update: {
                    "content"?: string,"created_at"?: string,"embedding"?: string | null,"id"?: string,"injection_score"?: number,"ordinal"?: number,"page"?: number | null,"quarantined"?: boolean,"source_id"?: string,"token_estimate"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "source_chunks_source_id_fkey"
      columns: ["source_id"]
isOneToOne: false
      referencedRelation: "sources"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "source_chunks_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"sources": {
                  Row: {
                    "business": boolean | null,"campaign_id": string | null,"created_at": string,"created_by": string | null,"error": string | null,"error_code": string | null,"error_params": NonNullable<Json>,"id": string,"kind": Database["public"]['Enums']["source_kind"],"mime": string | null,"offer_hint_dismissed": boolean,"page_count": number | null,"pending_campaign": boolean,"role": Database["public"]['Enums']["source_role"],"security": NonNullable<Json>,"sha256": string | null,"size_bytes": number | null,"status": Database["public"]['Enums']["source_status"],"storage_path": string | null,"suggested_role": Database["public"]['Enums']["source_role"] | null,"summary": string | null,"title": string,"updated_at": string,"url": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "business"?: never,"campaign_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"error"?: string | null,"error_code"?: string | null,"error_params"?: NonNullable<Json>,"id"?: string,"kind": Database["public"]['Enums']["source_kind"],"mime"?: string | null,"offer_hint_dismissed"?: boolean,"page_count"?: number | null,"pending_campaign"?: boolean,"role": Database["public"]['Enums']["source_role"],"security"?: NonNullable<Json>,"sha256"?: string | null,"size_bytes"?: number | null,"status"?: Database["public"]['Enums']["source_status"],"storage_path"?: string | null,"suggested_role"?: Database["public"]['Enums']["source_role"] | null,"summary"?: string | null,"title"?: string,"updated_at"?: string,"url"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "business"?: never,"campaign_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"error"?: string | null,"error_code"?: string | null,"error_params"?: NonNullable<Json>,"id"?: string,"kind"?: Database["public"]['Enums']["source_kind"],"mime"?: string | null,"offer_hint_dismissed"?: boolean,"page_count"?: number | null,"pending_campaign"?: boolean,"role"?: Database["public"]['Enums']["source_role"],"security"?: NonNullable<Json>,"sha256"?: string | null,"size_bytes"?: number | null,"status"?: Database["public"]['Enums']["source_status"],"storage_path"?: string | null,"suggested_role"?: Database["public"]['Enums']["source_role"] | null,"summary"?: string | null,"title"?: string,"updated_at"?: string,"url"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "sources_campaign_fkey"
      columns: ["workspace_id","campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "sources_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"strategies": {
                  Row: {
                    "created_at": string,"created_by": string | null,"definition": NonNullable<Json>,"id": string,"name": string,"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"definition": NonNullable<Json>,"id"?: string,"name": string,"updated_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"definition"?: NonNullable<Json>,"id"?: string,"name"?: string,"updated_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "strategies_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"style_profiles": {
                  Row: {
                    "created_at": string,"id": string,"source_ids": (string)[],"tone": NonNullable<Json>,"updated_at": string,"visual": NonNullable<Json>,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"source_ids"?: (string)[],"tone"?: NonNullable<Json>,"updated_at"?: string,"visual"?: NonNullable<Json>,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"source_ids"?: (string)[],"tone"?: NonNullable<Json>,"updated_at"?: string,"visual"?: NonNullable<Json>,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "style_profiles_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: true
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"workspace_invitations": {
                  Row: {
                    "accepted_at": string | null,"accepted_by": string | null,"created_at": string,"email": string,"expires_at": string,"id": string,"invited_by": string | null,"role": Database["public"]['Enums']["workspace_role"],"token_hash": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "accepted_at"?: string | null,"accepted_by"?: string | null,"created_at"?: string,"email": string,"expires_at"?: string,"id"?: string,"invited_by"?: string | null,"role": Database["public"]['Enums']["workspace_role"],"token_hash": string,"workspace_id": string
                  }
                  Update: {
                    "accepted_at"?: string | null,"accepted_by"?: string | null,"created_at"?: string,"email"?: string,"expires_at"?: string,"id"?: string,"invited_by"?: string | null,"role"?: Database["public"]['Enums']["workspace_role"],"token_hash"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "workspace_invitations_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"workspace_members": {
                  Row: {
                    "created_at": string,"id": string,"role": Database["public"]['Enums']["workspace_role"],"sessions_valid_after": string | null,"status": Database["public"]['Enums']["member_status"],"suspended_at": string | null,"suspended_by": string | null,"suspended_reason": string | null,"user_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"role": Database["public"]['Enums']["workspace_role"],"sessions_valid_after"?: string | null,"status"?: Database["public"]['Enums']["member_status"],"suspended_at"?: string | null,"suspended_by"?: string | null,"suspended_reason"?: string | null,"user_id": string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"role"?: Database["public"]['Enums']["workspace_role"],"sessions_valid_after"?: string | null,"status"?: Database["public"]['Enums']["member_status"],"suspended_at"?: string | null,"suspended_by"?: string | null,"suspended_reason"?: string | null,"user_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "workspace_members_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"workspace_security": {
                  Row: {
                    "allowed_domains": (string)[],"allowed_providers": (string)[],"azure_tenants": (string)[],"reauth_hours": number | null,"sso_required": boolean,"updated_at": string,"updated_by": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "allowed_domains"?: (string)[],"allowed_providers"?: (string)[],"azure_tenants"?: (string)[],"reauth_hours"?: number | null,"sso_required"?: boolean,"updated_at"?: string,"updated_by"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "allowed_domains"?: (string)[],"allowed_providers"?: (string)[],"azure_tenants"?: (string)[],"reauth_hours"?: number | null,"sso_required"?: boolean,"updated_at"?: string,"updated_by"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "workspace_security_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: true
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"workspaces": {
                  Row: {
                    "created_at": string,"default_language": string,"id": string,"name": string,"review_written_posts": boolean,"timezone": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"default_language"?: string,"id"?: string,"name": string,"review_written_posts"?: boolean,"timezone"?: string
                  }
                  Update: {
                    "created_at"?: string,"default_language"?: string,"id"?: string,"name"?: string,"review_written_posts"?: boolean,"timezone"?: string
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            "social_accounts_safe": {
                  Row: {
                    "connected_by": string | null,"created_at": string,"display_name": string,"expires_at": string | null,"external_id": string,"handle": string | null,"id": string,"meta": NonNullable<Json>,"provider": Database["public"]['Enums']["channel"],"refresh_expires_at": string | null,"scopes": (string)[],"status": Database["public"]['Enums']["account_status"],"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                           "connected_by"?: string | null,"created_at"?: string | null,"display_name"?: string | null,"expires_at"?: string | null,"external_id"?: string | null,"handle"?: string | null,"id"?: string | null,"meta"?: Json | null,"provider"?: Database["public"]['Enums']["channel"] | null,"refresh_expires_at"?: string | null,"scopes"?: (string)[] | null,"status"?: Database["public"]['Enums']["account_status"] | null,"updated_at"?: string | null,"workspace_id"?: string | null
                         }
                        Update: {
                           "connected_by"?: string | null,"created_at"?: string | null,"display_name"?: string | null,"expires_at"?: string | null,"external_id"?: string | null,"handle"?: string | null,"id"?: string | null,"meta"?: Json | null,"provider"?: Database["public"]['Enums']["channel"] | null,"refresh_expires_at"?: string | null,"scopes"?: (string)[] | null,"status"?: Database["public"]['Enums']["account_status"] | null,"updated_at"?: string | null,"workspace_id"?: string | null
                         }
                        Relationships: [
                    {
      foreignKeyName: "social_accounts_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Functions: {
            "accept_invitation":
{ Args: { "invite_token": string }; Returns: string
                           },
"acknowledge_security_event":
{ Args: { "event": string }; Returns: undefined
                           },
"add_review_comment":
{ Args: { "comment_body": string,"post": string }; Returns: string
                           },
"adjust_campaign_look":
{ Args: { "campaign": string,"choice": string }; Returns: undefined
                           },
"ai_spend_today":
{ Args: { "ws": string }; Returns: number
                           },
"approval_requirements":
{ Args: { "post": string }; Returns: Json
                           },
"approval_rule_matches":
{ Args: { "conditions": Json,"ws": string }; Returns: number
                           },
"begin_publish":
{ Args: { "scheduled": string }; Returns: {
              "ai_generated": boolean,
"attempts": number,
"created_at": string,
"created_by": string | null,
"error_code": string | null,
"external_post_id": string | null,
"id": string,
"idempotency_key": string,
"last_error": string | null,
"permalink": string | null,
"post_variant_id": string,
"post_version_id": string,
"provider_state": NonNullable<Json>,
"published_at": string | null,
"scheduled_at": string,
"social_account_id": string,
"status": Database["public"]['Enums']["schedule_status"],
"updated_at": string,
"workspace_id": string
            }[]
                          SetofOptions: {
        from: "*"
        to: "scheduled_posts"
        isOneToOne: false
        isSetofReturn: true
      } },
"brand_reading_pending":
{ Args: { "ws": string }; Returns: boolean
                           },
"campaign_assets":
{ Args: { "campaign": string }; Returns: {
              "created_at": string,"cutout_path": string,"description": string,"id": string,"kind": Database["public"]['Enums']["asset_kind"],"source_id": string,"tags": Json,"workspace_id": string
            }[]
                           },
"campaign_facts":
{ Args: { "campaign": string,"k": number,"query": string }; Returns: {
              "attribute": Database["public"]['Enums']["fact_attribute"],"currency": string,"distance": number,"id": string,"page": number,"source_id": string,"status": Database["public"]['Enums']["fact_status"],"subject": string,"value_date": string,"value_number": number,"value_text": string
            }[]
                           },
"cancel_scheduled_post":
{ Args: { "scheduled": string }; Returns: undefined
                           },
"change_member_role":
{ Args: { "member": string,"new_role": Database["public"]['Enums']["workspace_role"] }; Returns: Json
                           },
"choose_campaign_option":
{ Args: { "campaign": string,"choice": number,"skip_next_time"?: boolean }; Returns: undefined
                           },
"claim_jobs":
{ Args: { "batch": number }; Returns: {
              "attempts": number,
"created_at": string,
"dedupe_key": string | null,
"finished_at": string | null,
"id": string,
"last_error": string | null,
"locked_at": string | null,
"max_attempts": number,
"payload": NonNullable<Json>,
"rerun": boolean,
"run_at": string,
"status": Database["public"]['Enums']["job_status"],
"type": Database["public"]['Enums']["job_type"],
"updated_at": string,
"workspace_id": string
            }[]
                          SetofOptions: {
        from: "*"
        to: "jobs"
        isOneToOne: false
        isSetofReturn: true
      } },
"claim_preview":
{ Args: { "post": string }; Returns: {
              "revision": number,"token": string
            }[]
                           },
"connect_social_account":
{ Args: { "access_enc": string,"access_expires": string,"account_display_name": string,"account_external_id": string,"account_handle": string,"account_meta": Json,"account_provider": Database["public"]['Enums']["channel"],"account_scopes": (string)[],"refresh_enc": string,"refresh_expires": string,"ws": string }; Returns: string
                           },
"count_assets":
{ Args: { "for_campaign"?: string,"only_kind"?: Database["public"]['Enums']["asset_kind"],"query"?: string,"ws": string }; Returns: number
                           },
"create_campaign":
{ Args: { "campaign_action": Database["public"]['Enums']["desired_action"],"campaign_audience": string,"campaign_channels": (Database["public"]['Enums']["channel"])[],"campaign_content_type"?: Database["public"]['Enums']["content_type"],"campaign_files"?: (string)[],"campaign_languages": (string)[],"campaign_link": string,"campaign_message": string,"campaign_name": string,"campaign_objective": Database["public"]['Enums']["campaign_objective"],"campaign_objective_details": string,"campaign_offer"?: string,"campaign_tone"?: Database["public"]['Enums']["content_tone"],"excluded_attrs"?: (string)[],"excluded_facts"?: (string)[],"recommendation"?: string,"source_ids"?: (string)[],"ws": string }; Returns: string
                           },
"create_file_source":
{ Args: { "file_mime": string,"file_name": string,"file_size": number,"for_campaign"?: boolean,"source_role": Database["public"]['Enums']["source_role"],"ws": string }; Returns: {
              "source_id": string,"storage_path": string
            }[]
                           },
"create_url_source":
{ Args: { "source_role": Database["public"]['Enums']["source_role"],"source_url": string,"ws": string }; Returns: string
                           },
"create_workspace":
{ Args: { "workspace_name": string }; Returns: string
                           },
"delete_approval_rule":
{ Args: { "rule": string,"ws": string }; Returns: Json
                           },
"delete_strategy":
{ Args: { "strategy": string }; Returns: undefined
                           },
"demo_identity_list":
{ Args: Record<PropertyKey, never>; Returns: {
              "disabled": boolean,"email": string,"hosted_domain": string,"name": string,"provider": string
            }[]
                           },
"design_written_posts":
{ Args: { "campaign": string,"skip_next_time"?: boolean }; Returns: number
                           },
"disconnect_social_account":
{ Args: { "account": string }; Returns: undefined
                           },
"dismiss_offer_hint":
{ Args: { "source": string }; Returns: undefined
                           },
"dismiss_recommendation":
{ Args: { "recommendation": string }; Returns: undefined
                           },
"edit_post":
{ Args: { "new_caption": string,"new_cta": string,"new_hashtags": (string)[],"new_headline": string,"new_link": string,"new_slides": Json,"post": string }; Returns: undefined
                           },
"end_experiment":
{ Args: { "experiment": string }; Returns: undefined
                           },
"end_member_sessions":
{ Args: { "member": string }; Returns: Json
                           },
"end_my_session":
{ Args: { "session": string }; Returns: boolean
                           },
"enqueue_job":
{ Args: { "at"?: string,"job": Database["public"]['Enums']["job_type"],"job_payload": Json,"key": string,"ws": string }; Returns: undefined
                           },
"ensure_workspace":
{ Args: { "default_name": string }; Returns: string
                           },
"finish_job":
{ Args: { "job": string }; Returns: undefined
                           },
"finish_upload":
{ Args: { "source": string }; Returns: undefined
                           },
"first_membership":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"get_invitation":
{ Args: { "invite_token": string }; Returns: {
              "accepted": boolean,"email": string,"expired": boolean,"role": Database["public"]['Enums']["workspace_role"],"workspace_name": string
            }[]
                           },
"give_up_stuck_publishes":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"invite_member":
{ Args: { "invitee_email": string,"invitee_role": Database["public"]['Enums']["workspace_role"],"ws": string }; Returns: {
              "expires_at": string,"invitation_id": string,"token": string
            }[]
                           },
"list_workspace_members":
{ Args: { "ws": string }; Returns: {
              "created_at": string,"email": string,"id": string,"last_sign_in_at": string,"role": Database["public"]['Enums']["workspace_role"],"status": Database["public"]['Enums']["member_status"],"suspended_at": string,"suspended_reason": string,"user_id": string
            }[]
                           },
"mark_notifications_read":
{ Args: { "ids": (string)[],"ws": string }; Returns: undefined
                           },
"match_campaign_chunks":
{ Args: { "campaign": string,"k": number,"query": string }; Returns: {
              "content": string,"distance": number,"id": string,"ordinal": number,"page": number,"source_id": string
            }[]
                           },
"member_emails":
{ Args: { "users": (string)[],"ws": string }; Returns: {
              "email": string,"user_id": string
            }[]
                           },
"member_footprint":
{ Args: { "member": string }; Returns: Json
                           },
"move_source_to_campaign":
{ Args: { "campaign": string,"source": string }; Returns: undefined
                           },
"my_access":
{ Args: { "quiet"?: boolean,"ws": string }; Returns: Json
                           },
"my_sessions":
{ Args: Record<PropertyKey, never>; Returns: {
              "created_at": string,"current": boolean,"demo": boolean,"id": string,"last_active_at": string,"provider": string,"revoked": boolean,"user_agent": string
            }[]
                           },
"orphaned_files":
{ Args: { "max_rows": number,"older_than": string }; Returns: {
              "bucket": string,"name": string
            }[]
                           },
"posts_awaiting_my_approval":
{ Args: { "ws": string }; Returns: number
                           },
"preview_workspace_security":
{ Args: { "domains": (string)[],"providers": (string)[],"reauth": number,"sso": boolean,"tenants": (string)[],"ws": string }; Returns: {
              "email": string,"reason": string
            }[]
                           },
"receive_meta_revocation":
{ Args: { "key": string,"request_kind"?: string,"signed": string }; Returns: boolean
                           },
"record_idp_check":
{ Args: { "detail"?: string,"new_refresh_enc"?: string,"outcome": string,"session": string }; Returns: undefined
                           },
"record_render":
{ Args: { "image_ratio": string,"rendered_version": string,"slide_number": number }; Returns: undefined
                           },
"record_security_event":
{ Args: { "action_name": string,"details"?: Json,"entity"?: string,"entity_kind"?: string,"level": Database["public"]['Enums']["security_severity"],"what": Database["public"]['Enums']["security_event_kind"],"why": string,"ws": string }; Returns: string
                           },
"refresh_recommendations":
{ Args: { "ws": string }; Returns: undefined
                           },
"register_demo_session":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"register_session":
{ Args: { "refresh_enc": string }; Returns: Json
                           },
"reinstate_member":
{ Args: { "member": string }; Returns: Json
                           },
"relabel_source":
{ Args: { "new_role": Database["public"]['Enums']["source_role"],"source": string }; Returns: undefined
                           },
"release_quarantine":
{ Args: { "source": string }; Returns: number
                           },
"remove_member":
{ Args: { "accounts": string,"member": string,"scheduled": string }; Returns: Json
                           },
"remove_statement":
{ Args: { "flag": string }; Returns: undefined
                           },
"reopen_post":
{ Args: { "post": string }; Returns: undefined
                           },
"request_analytics_sync":
{ Args: { "ws": string }; Returns: number
                           },
"request_brand_reading":
{ Args: { "ws": string }; Returns: undefined
                           },
"request_campaign_suggestion":
{ Args: { "source_ids": (string)[],"ws": string }; Returns: string
                           },
"request_idp_check":
{ Args: { "ws": string }; Returns: Json
                           },
"requeue_if_rerun":
{ Args: { "job": string }; Returns: boolean
                           },
"reschedule_post":
{ Args: { "publish_at": string,"scheduled": string }; Returns: undefined
                           },
"reserve_storage":
{ Args: { "extra_bytes": number,"file_bytes": number,"source": string }; Returns: boolean
                           },
"resolve_fact_conflict":
{ Args: { "conflict": string,"fact"?: string,"seen"?: (string)[] }; Returns: undefined
                           },
"resolve_flag":
{ Args: { "flag": string }; Returns: undefined
                           },
"resolve_missing_fact":
{ Args: { "fact_currency": string,"fact_value_date": string,"fact_value_number": number,"fact_value_text": string,"flag": string,"post_texts": Json,"save_fact": boolean }; Returns: number
                           },
"resolve_review_comment":
{ Args: { "comment": string,"done": boolean }; Returns: undefined
                           },
"retry_campaign":
{ Args: { "campaign": string }; Returns: undefined
                           },
"retry_scheduled_post":
{ Args: { "scheduled": string }; Returns: undefined
                           },
"retry_source":
{ Args: { "source": string }; Returns: undefined
                           },
"revoke_invitation":
{ Args: { "invitation": string }; Returns: undefined
                           },
"revoke_meta_accounts":
{ Args: { "meta_user": string,"wipe"?: boolean }; Returns: number
                           },
"rewrite_post":
{ Args: { "instruction": string,"post": string }; Returns: undefined
                           },
"save_approval_rule":
{ Args: { "conditions": Json,"roles": (Database["public"]['Enums']["workspace_role"])[],"rule": string,"rule_enabled": boolean,"rule_name": string,"ws": string }; Returns: Json
                           },
"save_brand_kit":
{ Args: { "kit_colors": Json,"kit_fonts": Json,"kit_voice_notes": string,"ws": string }; Returns: undefined
                           },
"save_design":
{ Args: { "base_revision": number,"design": Json,"post": string }; Returns: number
                           },
"save_strategy":
{ Args: { "strategy": string,"strategy_definition": Json,"strategy_name": string,"ws": string }; Returns: string
                           },
"save_workspace_security":
{ Args: { "domains": (string)[],"providers": (string)[],"reauth": number,"sso": boolean,"tenants": (string)[],"ws": string }; Returns: Json
                           },
"schedule_post":
{ Args: { "account": string,"ai_label": boolean,"post": string,"publish_at": string }; Returns: string
                           },
"schema_ready":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"search_assets":
{ Args: { "for_campaign"?: string,"only_kind"?: Database["public"]['Enums']["asset_kind"],"page_offset"?: number,"page_size"?: number,"query"?: string,"ws": string }; Returns: {
              "bucket": string,"created_at": string,"description": string,"description_edited": boolean,"height": number,"id": string,"kind": Database["public"]['Enums']["asset_kind"],"mime": string,"source_id": string,"source_status": Database["public"]['Enums']["source_status"],"source_title": string,"source_url": string,"storage_path": string,"width": number
            }[]
                           },
"set_brand_logo":
{ Args: { "default_colors": Json,"default_fonts": Json,"logo": string,"ws": string }; Returns: undefined
                           },
"set_demo_identity_disabled":
{ Args: { "identity_email": string,"off": boolean }; Returns: boolean
                           },
"set_item_content_type":
{ Args: { "item": string,"new_type": Database["public"]['Enums']["content_type"] }; Returns: undefined
                           },
"set_post_content_type":
{ Args: { "new_type": Database["public"]['Enums']["content_type"],"post": string }; Returns: undefined
                           },
"stale_previews":
{ Args: { "max_rows": number,"older_than": string }; Returns: {
              "name": string
            }[]
                           },
"start_experiment":
{ Args: { "arm_names": (string)[],"arm_types": (Database["public"]['Enums']["content_type"])[],"campaign_action": Database["public"]['Enums']["desired_action"],"campaign_audience": string,"campaign_channels": (Database["public"]['Enums']["channel"])[],"campaign_languages": (string)[],"campaign_link": string,"campaign_message": string,"campaign_objective": Database["public"]['Enums']["campaign_objective"],"campaign_objective_details": string,"campaign_tone"?: Database["public"]['Enums']["content_tone"],"experiment_name": string,"source_ids": (string)[],"ws": string }; Returns: string
                           },
"stop_using_fact":
{ Args: { "fact": string }; Returns: undefined
                           },
"submit_previews":
{ Args: { "image_ratios": (string)[],"post": string,"preview": string }; Returns: undefined
                           },
"suspend_member":
{ Args: { "accounts": string,"member": string,"reason": string,"scheduled": string }; Returns: Json
                           },
"sync_post_status":
{ Args: { "post": string }; Returns: undefined
                           },
"transition_post":
{ Args: { "post": string,"to_status": Database["public"]['Enums']["post_status"] }; Returns: Json
                           },
"unused_backgrounds":
{ Args: { "max_rows": number,"older_than": string }; Returns: {
              "id": string,"storage_path": string
            }[]
                           },
"workspace_owner_emails":
{ Args: { "ws": string }; Returns: {
              "email": string
            }[]
                           },
"workspace_storage_bytes":
{ Args: { "ws": string }; Returns: number
                           },
"write_campaign_again":
{ Args: { "campaign": string }; Returns: undefined
                           }
          }
          Enums: {
            "account_status": "active"|"needs_reconnect"|"disconnected","asset_kind": "image"|"video"|"logo","campaign_objective": "promotion"|"launch"|"event"|"awareness","campaign_status": "draft"|"generating"|"needs_model"|"ready"|"failed"|"archived","channel": "bluesky"|"linkedin"|"instagram"|"facebook","content_origin": "app_post"|"imported","content_tone": "playful"|"warm"|"professional"|"bold","content_type": "informative"|"entertaining"|"inspirational"|"promotional"|"announcement"|"behind_the_scenes"|"social_proof"|"interactive","desired_action": "buy"|"book"|"quote"|"visit"|"contact"|"learn_more"|"sign_up","experiment_status": "running"|"complete"|"cancelled","fact_attribute": "price"|"discount"|"promo_start_date"|"promo_end_date"|"feature"|"terms"|"contact"|"location"|"hours"|"other","fact_check_status": "unchecked"|"agreed"|"disagreed"|"ungrounded"|"conflict","fact_conflict_status": "open"|"resolved","fact_status": "extracted"|"confirmed"|"rejected","flag_kind": "missing_fact"|"unverified_claim"|"over_limit"|"excluded_detail"|"review_issue","flag_status": "open"|"resolved","formality_level": "casual"|"neutral"|"polite"|"formal","job_status": "queued"|"running"|"done"|"failed","job_type": "ingest_extract"|"ingest_embed"|"ingest_facts"|"ingest_style"|"generate_campaign"|"transcreate_campaign"|"check_post"|"rewrite_post"|"verify_claims"|"publish_post"|"refresh_token"|"check_idp_session"|"email_security_alerts"|"crosscheck_facts"|"sync_account_media"|"sync_metrics"|"classify_content"|"compute_recommendations"|"design_post"|"review_post"|"polish_post"|"analyze_brand"|"generate_backgrounds"|"suggest_campaign"|"check_copy"|"adjust_campaign_look"|"draw_post","label_source": "campaign"|"classifier"|"person","media_kind": "reel"|"video"|"image"|"carousel"|"text","member_status": "active"|"suspended","notification_kind": "review_requested"|"changes_requested"|"approved"|"comment"|"published"|"publish_failed"|"needs_attention"|"account_needs_reconnect"|"security_alert","post_format": "single"|"carousel","post_status": "draft"|"in_review"|"changes_requested"|"approved"|"scheduled"|"publishing"|"published"|"failed","recommendation_kind": "do_more"|"do_less"|"try","schedule_status": "scheduled"|"publishing"|"published"|"failed"|"cancelled"|"needs_attention","security_event_kind": "permission_denied"|"approval_rule_denied"|"sso_denied"|"reauth_required"|"session_ended"|"member_suspended"|"idp_revoked"|"file_blocked"|"url_blocked"|"injection_suspected"|"rate_limited","security_severity": "low"|"medium"|"high","source_kind": "file"|"url","source_role": "fact_source"|"style_reference"|"asset_only","source_status": "uploading"|"pending"|"processing"|"ready"|"failed"|"needs_model","sync_status": "idle"|"running"|"ok"|"failed"|"needs_scopes"|"unsupported","workspace_role": "owner"|"editor"|"reviewer"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            "account_status": ["active", "needs_reconnect", "disconnected"],"asset_kind": ["image", "video", "logo"],"campaign_objective": ["promotion", "launch", "event", "awareness"],"campaign_status": ["draft", "generating", "needs_model", "ready", "failed", "archived"],"channel": ["bluesky", "linkedin", "instagram", "facebook"],"content_origin": ["app_post", "imported"],"content_tone": ["playful", "warm", "professional", "bold"],"content_type": ["informative", "entertaining", "inspirational", "promotional", "announcement", "behind_the_scenes", "social_proof", "interactive"],"desired_action": ["buy", "book", "quote", "visit", "contact", "learn_more", "sign_up"],"experiment_status": ["running", "complete", "cancelled"],"fact_attribute": ["price", "discount", "promo_start_date", "promo_end_date", "feature", "terms", "contact", "location", "hours", "other"],"fact_check_status": ["unchecked", "agreed", "disagreed", "ungrounded", "conflict"],"fact_conflict_status": ["open", "resolved"],"fact_status": ["extracted", "confirmed", "rejected"],"flag_kind": ["missing_fact", "unverified_claim", "over_limit", "excluded_detail", "review_issue"],"flag_status": ["open", "resolved"],"formality_level": ["casual", "neutral", "polite", "formal"],"job_status": ["queued", "running", "done", "failed"],"job_type": ["ingest_extract", "ingest_embed", "ingest_facts", "ingest_style", "generate_campaign", "transcreate_campaign", "check_post", "rewrite_post", "verify_claims", "publish_post", "refresh_token", "check_idp_session", "email_security_alerts", "crosscheck_facts", "sync_account_media", "sync_metrics", "classify_content", "compute_recommendations", "design_post", "review_post", "polish_post", "analyze_brand", "generate_backgrounds", "suggest_campaign", "check_copy", "adjust_campaign_look", "draw_post"],"label_source": ["campaign", "classifier", "person"],"media_kind": ["reel", "video", "image", "carousel", "text"],"member_status": ["active", "suspended"],"notification_kind": ["review_requested", "changes_requested", "approved", "comment", "published", "publish_failed", "needs_attention", "account_needs_reconnect", "security_alert"],"post_format": ["single", "carousel"],"post_status": ["draft", "in_review", "changes_requested", "approved", "scheduled", "publishing", "published", "failed"],"recommendation_kind": ["do_more", "do_less", "try"],"schedule_status": ["scheduled", "publishing", "published", "failed", "cancelled", "needs_attention"],"security_event_kind": ["permission_denied", "approval_rule_denied", "sso_denied", "reauth_required", "session_ended", "member_suspended", "idp_revoked", "file_blocked", "url_blocked", "injection_suspected", "rate_limited"],"security_severity": ["low", "medium", "high"],"source_kind": ["file", "url"],"source_role": ["fact_source", "style_reference", "asset_only"],"source_status": ["uploading", "pending", "processing", "ready", "failed", "needs_model"],"sync_status": ["idle", "running", "ok", "failed", "needs_scopes", "unsupported"],"workspace_role": ["owner", "editor", "reviewer"]
          }
        }
} as const
