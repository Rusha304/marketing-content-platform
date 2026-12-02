
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "ai_calls": {
                  Row: {
                    "cache_key": string | null,"created_at": string,"error": string | null,"id": string,"input_tokens": number | null,"latency_ms": number | null,"model": string,"output": Json | null,"output_tokens": number | null,"provider": string,"status": string,"task": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "cache_key"?: string | null,"created_at"?: string,"error"?: string | null,"id"?: string,"input_tokens"?: number | null,"latency_ms"?: number | null,"model": string,"output"?: Json | null,"output_tokens"?: number | null,"provider": string,"status": string,"task": string,"workspace_id": string
                  }
                  Update: {
                    "cache_key"?: string | null,"created_at"?: string,"error"?: string | null,"id"?: string,"input_tokens"?: number | null,"latency_ms"?: number | null,"model"?: string,"output"?: Json | null,"output_tokens"?: number | null,"provider"?: string,"status"?: string,"task"?: string,"workspace_id"?: string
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
                },"assets": {
                  Row: {
                    "bucket": string,"created_at": string,"description": string | null,"description_edited": boolean,"focal_point": Json | null,"height": number | null,"id": string,"kind": Database["public"]['Enums']["asset_kind"],"mime": string | null,"size_bytes": number | null,"source_id": string | null,"storage_path": string,"width": number | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "bucket"?: string,"created_at"?: string,"description"?: string | null,"description_edited"?: boolean,"focal_point"?: Json | null,"height"?: number | null,"id"?: string,"kind": Database["public"]['Enums']["asset_kind"],"mime"?: string | null,"size_bytes"?: number | null,"source_id"?: string | null,"storage_path": string,"width"?: number | null,"workspace_id": string
                  }
                  Update: {
                    "bucket"?: string,"created_at"?: string,"description"?: string | null,"description_edited"?: boolean,"focal_point"?: Json | null,"height"?: number | null,"id"?: string,"kind"?: Database["public"]['Enums']["asset_kind"],"mime"?: string | null,"size_bytes"?: number | null,"source_id"?: string | null,"storage_path"?: string,"width"?: number | null,"workspace_id"?: string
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
                    "colors": NonNullable<Json>,"created_at": string,"fonts": NonNullable<Json>,"id": string,"logo_source_id": string | null,"updated_at": string,"updated_by": string | null,"voice_notes": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "colors": NonNullable<Json>,"created_at"?: string,"fonts": NonNullable<Json>,"id"?: string,"logo_source_id"?: string | null,"updated_at"?: string,"updated_by"?: string | null,"voice_notes"?: string,"workspace_id": string
                  }
                  Update: {
                    "colors"?: NonNullable<Json>,"created_at"?: string,"fonts"?: NonNullable<Json>,"id"?: string,"logo_source_id"?: string | null,"updated_at"?: string,"updated_by"?: string | null,"voice_notes"?: string,"workspace_id"?: string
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
                },"facts": {
                  Row: {
                    "attribute": Database["public"]['Enums']["fact_attribute"],"chunk_id": string | null,"confidence": number,"created_at": string,"currency": string | null,"edited": boolean,"extracted_subject": string | null,"extracted_value_text": string | null,"id": string,"page": number | null,"source_id": string,"status": Database["public"]['Enums']["fact_status"],"subject": string,"updated_at": string,"updated_by": string | null,"value_date": string | null,"value_number": number | null,"value_text": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attribute": Database["public"]['Enums']["fact_attribute"],"chunk_id"?: string | null,"confidence"?: number,"created_at"?: string,"currency"?: string | null,"edited"?: boolean,"extracted_subject"?: string | null,"extracted_value_text"?: string | null,"id"?: string,"page"?: number | null,"source_id": string,"status"?: Database["public"]['Enums']["fact_status"],"subject": string,"updated_at"?: string,"updated_by"?: string | null,"value_date"?: string | null,"value_number"?: number | null,"value_text": string,"workspace_id": string
                  }
                  Update: {
                    "attribute"?: Database["public"]['Enums']["fact_attribute"],"chunk_id"?: string | null,"confidence"?: number,"created_at"?: string,"currency"?: string | null,"edited"?: boolean,"extracted_subject"?: string | null,"extracted_value_text"?: string | null,"id"?: string,"page"?: number | null,"source_id"?: string,"status"?: Database["public"]['Enums']["fact_status"],"subject"?: string,"updated_at"?: string,"updated_by"?: string | null,"value_date"?: string | null,"value_number"?: number | null,"value_text"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "facts_chunk_id_fkey"
      columns: ["chunk_id"]
isOneToOne: false
      referencedRelation: "source_chunks"
      referencedColumns: ["id"]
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
                },"jobs": {
                  Row: {
                    "attempts": number,"created_at": string,"dedupe_key": string | null,"finished_at": string | null,"id": string,"last_error": string | null,"locked_at": string | null,"max_attempts": number,"payload": NonNullable<Json>,"run_at": string,"status": Database["public"]['Enums']["job_status"],"type": Database["public"]['Enums']["job_type"],"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"created_at"?: string,"dedupe_key"?: string | null,"finished_at"?: string | null,"id"?: string,"last_error"?: string | null,"locked_at"?: string | null,"max_attempts"?: number,"payload"?: NonNullable<Json>,"run_at"?: string,"status"?: Database["public"]['Enums']["job_status"],"type": Database["public"]['Enums']["job_type"],"updated_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "attempts"?: number,"created_at"?: string,"dedupe_key"?: string | null,"finished_at"?: string | null,"id"?: string,"last_error"?: string | null,"locked_at"?: string | null,"max_attempts"?: number,"payload"?: NonNullable<Json>,"run_at"?: string,"status"?: Database["public"]['Enums']["job_status"],"type"?: Database["public"]['Enums']["job_type"],"updated_at"?: string,"workspace_id"?: string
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
                },"source_chunks": {
                  Row: {
                    "content": string,"created_at": string,"embedding": string | null,"id": string,"ordinal": number,"page": number | null,"source_id": string,"token_estimate": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "content": string,"created_at"?: string,"embedding"?: string | null,"id"?: string,"ordinal": number,"page"?: number | null,"source_id": string,"token_estimate"?: number,"workspace_id": string
                  }
                  Update: {
                    "content"?: string,"created_at"?: string,"embedding"?: string | null,"id"?: string,"ordinal"?: number,"page"?: number | null,"source_id"?: string,"token_estimate"?: number,"workspace_id"?: string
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
                    "created_at": string,"created_by": string | null,"error": string | null,"error_code": string | null,"error_params": NonNullable<Json>,"id": string,"kind": Database["public"]['Enums']["source_kind"],"mime": string | null,"page_count": number | null,"role": Database["public"]['Enums']["source_role"],"sha256": string | null,"size_bytes": number | null,"status": Database["public"]['Enums']["source_status"],"storage_path": string | null,"summary": string | null,"title": string,"updated_at": string,"url": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"error"?: string | null,"error_code"?: string | null,"error_params"?: NonNullable<Json>,"id"?: string,"kind": Database["public"]['Enums']["source_kind"],"mime"?: string | null,"page_count"?: number | null,"role": Database["public"]['Enums']["source_role"],"sha256"?: string | null,"size_bytes"?: number | null,"status"?: Database["public"]['Enums']["source_status"],"storage_path"?: string | null,"summary"?: string | null,"title"?: string,"updated_at"?: string,"url"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"error"?: string | null,"error_code"?: string | null,"error_params"?: NonNullable<Json>,"id"?: string,"kind"?: Database["public"]['Enums']["source_kind"],"mime"?: string | null,"page_count"?: number | null,"role"?: Database["public"]['Enums']["source_role"],"sha256"?: string | null,"size_bytes"?: number | null,"status"?: Database["public"]['Enums']["source_status"],"storage_path"?: string | null,"summary"?: string | null,"title"?: string,"updated_at"?: string,"url"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "sources_workspace_id_fkey"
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
                    "created_at": string,"id": string,"role": Database["public"]['Enums']["workspace_role"],"user_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"role": Database["public"]['Enums']["workspace_role"],"user_id": string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"role"?: Database["public"]['Enums']["workspace_role"],"user_id"?: string,"workspace_id"?: string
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
                },"workspaces": {
                  Row: {
                    "created_at": string,"default_language": string,"id": string,"name": string,"timezone": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"default_language"?: string,"id"?: string,"name": string,"timezone"?: string
                  }
                  Update: {
                    "created_at"?: string,"default_language"?: string,"id"?: string,"name"?: string,"timezone"?: string
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "accept_invitation":
{ Args: { "invite_token": string }; Returns: string
                           },
"change_member_role":
{ Args: { "member": string,"new_role": Database["public"]['Enums']["workspace_role"] }; Returns: undefined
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
"count_assets":
{ Args: { "only_kind"?: Database["public"]['Enums']["asset_kind"],"query"?: string,"ws": string }; Returns: number
                           },
"create_file_source":
{ Args: { "file_mime": string,"file_name": string,"file_size": number,"source_role": Database["public"]['Enums']["source_role"],"ws": string }; Returns: {
              "source_id": string,"storage_path": string
            }[]
                           },
"create_url_source":
{ Args: { "source_role": Database["public"]['Enums']["source_role"],"source_url": string,"ws": string }; Returns: string
                           },
"create_workspace":
{ Args: { "workspace_name": string }; Returns: string
                           },
"enqueue_job":
{ Args: { "at"?: string,"job": Database["public"]['Enums']["job_type"],"job_payload": Json,"key": string,"ws": string }; Returns: undefined
                           },
"ensure_workspace":
{ Args: { "default_name": string }; Returns: string
                           },
"finish_upload":
{ Args: { "source": string }; Returns: undefined
                           },
"get_invitation":
{ Args: { "invite_token": string }; Returns: {
              "accepted": boolean,"email": string,"expired": boolean,"role": Database["public"]['Enums']["workspace_role"],"workspace_name": string
            }[]
                           },
"invite_member":
{ Args: { "invitee_email": string,"invitee_role": Database["public"]['Enums']["workspace_role"],"ws": string }; Returns: {
              "expires_at": string,"invitation_id": string,"token": string
            }[]
                           },
"list_workspace_members":
{ Args: { "ws": string }; Returns: {
              "created_at": string,"email": string,"id": string,"role": Database["public"]['Enums']["workspace_role"],"user_id": string
            }[]
                           },
"orphaned_files":
{ Args: { "max_rows": number,"older_than": string }; Returns: {
              "bucket": string,"name": string
            }[]
                           },
"remove_member":
{ Args: { "member": string }; Returns: undefined
                           },
"reserve_storage":
{ Args: { "extra_bytes": number,"file_bytes": number,"source": string }; Returns: boolean
                           },
"retry_source":
{ Args: { "source": string }; Returns: undefined
                           },
"revoke_invitation":
{ Args: { "invitation": string }; Returns: undefined
                           },
"save_brand_kit":
{ Args: { "kit_colors": Json,"kit_fonts": Json,"kit_voice_notes": string,"ws": string }; Returns: undefined
                           },
"schema_ready":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"search_assets":
{ Args: { "only_kind"?: Database["public"]['Enums']["asset_kind"],"page_offset"?: number,"page_size"?: number,"query"?: string,"ws": string }; Returns: {
              "bucket": string,"created_at": string,"description": string,"description_edited": boolean,"height": number,"id": string,"kind": Database["public"]['Enums']["asset_kind"],"mime": string,"source_id": string,"source_status": Database["public"]['Enums']["source_status"],"source_title": string,"source_url": string,"storage_path": string,"width": number
            }[]
                           },
"set_brand_logo":
{ Args: { "default_colors": Json,"default_fonts": Json,"logo": string,"ws": string }; Returns: undefined
                           },
"workspace_storage_bytes":
{ Args: { "ws": string }; Returns: number
                           }
          }
          Enums: {
            "asset_kind": "image"|"video"|"logo","fact_attribute": "price"|"discount"|"promo_start_date"|"promo_end_date"|"feature"|"terms"|"contact"|"location"|"hours"|"other","fact_status": "extracted"|"confirmed"|"rejected","job_status": "queued"|"running"|"done"|"failed","job_type": "ingest_extract"|"ingest_embed"|"ingest_facts"|"ingest_style","source_kind": "file"|"url","source_role": "fact_source"|"style_reference"|"asset_only","source_status": "uploading"|"pending"|"processing"|"ready"|"failed"|"needs_model","workspace_role": "owner"|"editor"|"reviewer"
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
            "asset_kind": ["image", "video", "logo"],"fact_attribute": ["price", "discount", "promo_start_date", "promo_end_date", "feature", "terms", "contact", "location", "hours", "other"],"fact_status": ["extracted", "confirmed", "rejected"],"job_status": ["queued", "running", "done", "failed"],"job_type": ["ingest_extract", "ingest_embed", "ingest_facts", "ingest_style"],"source_kind": ["file", "url"],"source_role": ["fact_source", "style_reference", "asset_only"],"source_status": ["uploading", "pending", "processing", "ready", "failed", "needs_model"],"workspace_role": ["owner", "editor", "reviewer"]
          }
        }
} as const
