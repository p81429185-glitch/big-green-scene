export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.1"
  }
  public: {
    Tables: {
      brand_settings: {
        Row: {
          created_at: string
          font_family: string
          icon_color: string
          id: string
          logo_url: string | null
          play_bg_color: string
          player_color: string
          progress_color: string
          skip_bg_color: string
          updated_at: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          font_family?: string
          icon_color?: string
          id?: string
          logo_url?: string | null
          play_bg_color?: string
          player_color?: string
          progress_color?: string
          skip_bg_color?: string
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          created_at?: string
          font_family?: string
          icon_color?: string
          id?: string
          logo_url?: string | null
          play_bg_color?: string
          player_color?: string
          progress_color?: string
          skip_bg_color?: string
          updated_at?: string
          user_id?: string | null
        }
        Relationships: []
      }
      folders: {
        Row: {
          created_at: string
          id: string
          name: string
          parent_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
          parent_id?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          parent_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "folders_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "folders"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string | null
          email: string | null
          id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          email?: string | null
          id: string
        }
        Update: {
          created_at?: string | null
          email?: string | null
          id?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      video_chapters: {
        Row: {
          created_at: string
          id: string
          timestamp_seconds: number
          title: string
          video_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          timestamp_seconds?: number
          title: string
          video_id: string
        }
        Update: {
          created_at?: string
          id?: string
          timestamp_seconds?: number
          title?: string
          video_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "video_chapters_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      video_embed_settings: {
        Row: {
          allowed_domains: string[]
          created_at: string
          id: string
          restrict_domain: boolean
          updated_at: string
          video_id: string
        }
        ComputedFields: never
        Insert: {
          allowed_domains?: string[]
          created_at?: string
          id?: string
          restrict_domain?: boolean
          updated_at?: string
          video_id: string
        }
        Update: {
          allowed_domains?: string[]
          created_at?: string
          id?: string
          restrict_domain?: boolean
          updated_at?: string
          video_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "video_embed_settings_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: true
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      video_views: {
        Row: {
          created_at: string
          id: string
          video_duration_seconds: number
          video_id: string
          viewer_session: string
          watch_duration_seconds: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          video_duration_seconds?: number
          video_id: string
          viewer_session: string
          watch_duration_seconds?: number
        }
        Update: {
          created_at?: string
          id?: string
          video_duration_seconds?: number
          video_id?: string
          viewer_session?: string
          watch_duration_seconds?: number
        }
        Relationships: [
          {
            foreignKeyName: "video_views_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      video_vsl_settings: {
        Row: {
          settings: NonNullable<Json>
          updated_at: string
          video_id: string
        }
        ComputedFields: never
        Insert: {
          settings?: NonNullable<Json>
          updated_at?: string
          video_id: string
        }
        Update: {
          settings?: NonNullable<Json>
          updated_at?: string
          video_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "video_vsl_settings_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: true
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      videos: {
        Row: {
          aspect_ratio: string | null
          audio_track_path: string | null
          created_at: string
          file_name: string
          folder_id: string | null
          id: string
          is_favorite: boolean
          is_processed: boolean
          mux_asset_id: string | null
          mux_playback_id: string | null
          mux_status: string
          plays: number
          processing_status: string
          size: number
          storage_path: string
          subtitles_srt: string | null
          thumbnail_url: string | null
          title: string
          transcription: string | null
        }
        ComputedFields: never
        Insert: {
          aspect_ratio?: string | null
          audio_track_path?: string | null
          created_at?: string
          file_name: string
          folder_id?: string | null
          id?: string
          is_favorite?: boolean
          is_processed?: boolean
          mux_asset_id?: string | null
          mux_playback_id?: string | null
          mux_status?: string
          plays?: number
          processing_status?: string
          size?: number
          storage_path: string
          subtitles_srt?: string | null
          thumbnail_url?: string | null
          title: string
          transcription?: string | null
        }
        Update: {
          aspect_ratio?: string | null
          audio_track_path?: string | null
          created_at?: string
          file_name?: string
          folder_id?: string | null
          id?: string
          is_favorite?: boolean
          is_processed?: boolean
          mux_asset_id?: string | null
          mux_playback_id?: string | null
          mux_status?: string
          plays?: number
          processing_status?: string
          size?: number
          storage_path?: string
          subtitles_srt?: string | null
          thumbnail_url?: string | null
          title?: string
          transcription?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "videos_folder_id_fkey"
            columns: ["folder_id"]
            isOneToOne: false
            referencedRelation: "folders"
            referencedColumns: ["id"]
          },
        ]
      }
      vsl_sessions: {
        Row: {
          created_at: string
          cta_clicked: boolean
          cta_shown: boolean
          device: string
          duration: number
          finished: boolean
          host: string
          played: boolean
          session_id: string
          unmuted: boolean
          updated_at: string
          utm_campaign: string
          utm_source: string
          video_id: string
          visitor_id: string
          watched: unknown
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          cta_clicked?: boolean
          cta_shown?: boolean
          device?: string
          duration?: number
          finished?: boolean
          host?: string
          played?: boolean
          session_id: string
          unmuted?: boolean
          updated_at?: string
          utm_campaign?: string
          utm_source?: string
          video_id: string
          visitor_id?: string
          watched?: unknown
        }
        Update: {
          created_at?: string
          cta_clicked?: boolean
          cta_shown?: boolean
          device?: string
          duration?: number
          finished?: boolean
          host?: string
          played?: boolean
          session_id?: string
          unmuted?: boolean
          updated_at?: string
          utm_campaign?: string
          utm_source?: string
          video_id?: string
          visitor_id?: string
          watched?: unknown
        }
        Relationships: [
          {
            foreignKeyName: "vsl_sessions_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      vsl_stats: {
        Args: { p_from: string; p_to: string; p_video_id: string }
        Returns: Json
      }
      vsl_track_merge: {
        Args: {
          p_cta_clicked: boolean
          p_cta_shown: boolean
          p_device: string
          p_duration: number
          p_finished: boolean
          p_host: string
          p_played: boolean
          p_session_id: string
          p_unmuted: boolean
          p_utm_campaign: string
          p_utm_source: string
          p_video_id: string
          p_visitor_id: string
          p_watched: string
        }
        Returns: string
      }
    }
    Enums: {
      app_role: "admin" | "user"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "user"],
    },
  },
} as const
