
import { createClient } from
    "https://cdn.jsdelivr.net/npm/@supabase/supabase-js/+esm";

const SUPABASE_URL = "https://apjxabqbzicichtbffof.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_aDsCUMeU5afiE484SAWOBg_1_P2qgsB";

export const supabase = createClient(
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY
);
