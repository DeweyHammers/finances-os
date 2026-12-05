/**
 * ComingScreen — what a tab shows until its real screen is built.
 *
 * PIECE 3 of plans/phone-app.md is the shell: the tabs exist and the phone is
 * connected, the screens themselves come with pieces 4–7. So each tab says
 * what will be here and shows a few row counts READ FROM THE DATABASE through
 * the same hooks the real screen will use — proof, on the phone, that the
 * whole data path works (the WebView → the cloud → the shared data layer).
 *
 * Each real screen replaces its use of this component; when the last one is
 * built this file goes away.
 */
import { Box, Skeleton, Typography } from "@mui/material";
import { useList } from "../data/queries";

interface ComingScreenProps {
  /** One sentence: what this tab will show. */
  what: string;
  /** Row counts to read as the proof of life: label + the data layer's resource name. */
  counts: readonly { label: string; resource: string }[];
}

function CountRow({ label, resource }: { label: string; resource: string }) {
  const { data, isError } = useList(resource);
  return (
    <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 2, minHeight: 48 }}>
      <Typography sx={{ fontSize: "0.95rem" }}>{label}</Typography>
      {isError ? (
        <Typography sx={{ fontSize: "0.85rem", color: "#f43f5e" }}>could not read</Typography>
      ) : data ? (
        <Typography sx={{ fontSize: "0.95rem", fontWeight: 700 }}>{data.length}</Typography>
      ) : (
        <Skeleton width={28} sx={{ bgcolor: "rgba(148, 163, 184, 0.15)" }} />
      )}
    </Box>
  );
}

export function ComingScreen({ what, counts }: ComingScreenProps) {
  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
      <Typography sx={{ color: "text.secondary", fontSize: "0.92rem" }}>
        {what} This screen comes in a later build.
      </Typography>

      <Box>
        <Typography sx={{ fontSize: "0.7rem", fontWeight: 700, letterSpacing: "0.08em", color: "text.secondary", mb: 0.75 }}>
          IN YOUR DATABASE
        </Typography>
        <Box sx={{ bgcolor: "background.paper", borderRadius: 2, px: 2, "& > * + *": { borderTop: "1px solid rgba(148, 163, 184, 0.14)" } }}>
          {counts.map((count) => (
            <CountRow key={count.resource} {...count} />
          ))}
        </Box>
      </Box>
    </Box>
  );
}
