# ==============================================================================
# ECUADOR TOP PEAKS - RETRO TERMINAL STYLE PROFILE VISUALIZER
# ==============================================================================
# This script generates an altitudinal profile comparing major Ecuadorian peaks,
# rendered in a retro-tech/cyberpunk terminal aesthetic.
# ==============================================================================

# --- 0. Load Libraries ---
suppressPackageStartupMessages({
    library(sf)
    library(elevatr)
    library(dplyr)
    library(ggplot2)
    library(ggshadow)
    library(geosphere)
    library(ggrepel) # For better label placement without overlaps
})

# --- 1. Configuration & Parameters ---

# AESTHETICS
terminal_bg     <- "#000000"   # Pure black background
terminal_green  <- "#39ff14"   # Neon terminal green
grid_color      <- "#1a4d1a"   # Darker green for background grids
font_family     <- "mono"      # Monospaced font for terminal look

# DATA PARAMETERS
# How far to scan either side of the peak (in km). 
# Total profile width will be double this.
scan_radius_km <- 40  
samples_per_profile <- 2000 # Number of elevation points to fetch per mountain

output_filename <- "ecuador_peaks_terminal.png"

# --- 2. Define Target Mountains (Ecuador) ---
# Coordinates for the top 8 prominent peaks/volcanoes
peaks_list <- data.frame(
    name = c("Chimborazo", "Cotopaxi", "Cayambe", "Antisana", 
             "El Altar", "Iliniza Sur", "Sangay", "Cotacachi"),
    lat = c(-1.4693, -0.6773, 0.0256, -0.4816, 
            -1.6636, -0.6644, -2.0033, 0.3597),
    lon = c(-78.8175, -78.4363, -77.9894, -78.1416, 
            -78.4125, -78.7158, -78.3374, -78.3507)
)

# --- 3. Helper Function: Fetch and Center Profile ---
# This function takes a peak coordinate, creates a line segment across it (West to East),
# fetches elevation, finds the actual highest point, and centers the X-axis on it.
get_centered_profile <- function(peak_name, peak_lat, peak_lon, radius_km, n_samples) {
    cat(sprintf("Processing %s...\n", peak_name))
    
    # 1. Define Start (West) and End (East) points relative to peak
    # Using geosphere::destPoint for accurate geodesic calculation
    start_point_coords <- destPoint(c(peak_lon, peak_lat), b = 270, d = radius_km * 1000)
    end_point_coords <- destPoint(c(peak_lon, peak_lat), b = 90, d = radius_km * 1000)
    
    # 2. Create Line String and sample points
    path_line <- st_sfc(st_linestring(rbind(start_point_coords, end_point_coords)), crs = 4326)
    points_on_path <- st_sample(path_line, size = n_samples, type = "regular")
    points_sf <- st_cast(st_as_sf(points_on_path), "POINT")
    
    # 3. Calculate cumulative distance along path
    start_sfc <- st_sfc(st_point(start_point_coords), crs = 4326)
    distances <- st_distance(points_sf, start_sfc)
    points_sf$raw_distance_m <- as.numeric(distances[, 1])
    
    # 4. Fetch Elevation
    coords_df <- as.data.frame(st_coordinates(points_sf))
    names(coords_df) <- c("x", "y")
    
    # Using z=12 for a good balance of speed and detail over large areas. 
    # Increase up to 14 for higher precision if needed (slower).
    elev_data <- get_elev_point(coords_df, prj = 4326, src = "aws", z = 14)
    
    df <- as.data.frame(elev_data)
    df$raw_distance_m <- points_sf$raw_distance_m
    
    # 5. Centering Logic
    # Find the index of the maximum elevation point in the fetched data
    max_elev_idx <- which.max(df$elevation)
    distance_at_peak <- df$raw_distance_m[max_elev_idx]
    
    # Recalculate distance so the peak is at 0km
    df_processed <- df %>%
        mutate(
            dist_km = (raw_distance_m - distance_at_peak) / 1000,
            elev_m = elevation,
            elev_ft = elevation * 3.28084,
            mountain_name = peak_name
        ) %>%
        select(mountain_name, dist_km, elev_m, elev_ft)
    
    return(df_processed)
}

# --- 4. Main Execution Loop ---

all_profiles_list <- list()

# Loop through defined peaks and gather data
for (i in 1:nrow(peaks_list)) {
    tryCatch({
        profile_data <- get_centered_profile(
            peak_name = peaks_list$name[i],
            peak_lat = peaks_list$lat[i],
            peak_lon = peaks_list$lon[i],
            radius_km = scan_radius_km,
            n_samples = samples_per_profile
        )
        all_profiles_list[[i]] <- profile_data
    }, error = function(e) {
        cat(sprintf("Error processing %s: %s\n", peaks_list$name[i], e$message))
    })
}

# Combine all individual profile dataframes into one
full_data_df <- bind_rows(all_profiles_list)

# Ensure mountain name is a factor ordered by peak height (for legend consistency)
peak_heights <- full_data_df %>%
    group_by(mountain_name) %>%
    summarise(max_elev = max(elev_m)) %>%
    arrange(desc(max_elev))

full_data_df$mountain_name <- factor(full_data_df$mountain_name, 
                                     levels = peak_heights$mountain_name)

# --- 5. Data Prep for Plotting Labels (SPLIT STYLE) ---

# A. Peak Elevation Labels (At the Summit)
# This will just show the height (e.g., "6263m")
peak_labels_df <- full_data_df %>%
    group_by(mountain_name) %>%
    filter(elev_m == max(elev_m)) %>%
    slice(1) %>%
    mutate(
        label_text = paste0(round(elev_m, 0), "m")
    )

# B. Mountain Name Labels (At the Far Right)
# This will just show the name (e.g., "CHIMBORAZO")
end_labels_df <- full_data_df %>%
    group_by(mountain_name) %>%
    filter(dist_km == max(dist_km)) %>% 
    slice(1)

# --- 6. The Plot (MULTICOLOR NEON) ---
cat("Generating Retro-Terminal Plot (Multicolor)...\n")

# 1. Define a palette of 8 distinct neon colors
neon_palette <- c(
    "#FF00FF", # Magenta
    "#00FFFF", # Cyan
    "#FFFF00", # Neon Yellow
    "#FF3131", # Neon Red
    "#39FF14", # Neon Green (Classic)
    "#FF5F00", # Neon Orange
    "#BF00FF", # Electric Purple
    "#0096FF"  # Bright Blue
)

# Define grid lines
y_grid_m <- seq(0, 7000, by = 1000) 
x_grid_km <- seq(-scan_radius_km, scan_radius_km, by = 20)

terminal_plot <- ggplot(full_data_df, aes(x = dist_km, y = elev_m)) +
    
    # --- Custom Grids (Keep these standard Green for the "UI" look) ---
    geom_hline(yintercept = y_grid_m, color = grid_color, linetype = "dotted", size = 0.3) +
    geom_vline(xintercept = x_grid_km, color = grid_color, linetype = "dotted", size = 0.3) +
    geom_vline(xintercept = 0, color = grid_color, linetype = "longdash", size = 0.5) +
    
    # --- The Profiles (Now colored by Mountain Name) ---
    geom_line(aes(group = mountain_name, color = mountain_name), alpha = 0.8, size = 0.8) +
    
    # --- A. Label: Peak Heights (Colored by Mountain) ---
    geom_text_repel(
        data = peak_labels_df, 
        aes(label = label_text, color = mountain_name), # Map color here
        family = font_family, 
        fontface = "bold", 
        size = 3,
        
        # MOVEMENT LOGIC:
        nudge_x = 5,          
        nudge_y = 200,        
        direction = "y",      
        
        # LINE LOGIC:
        segment.size = 0.3,        
        min.segment.length = 0,
        # Note: segment.color inherits from the text color automatically in newer ggrepel,
        # but we can force it inside aes if needed.
        show.legend = FALSE
    ) +
    
    # --- B. Label: Mountain Names (Colored by Mountain) ---
    geom_text_repel(
        data = end_labels_df,
        aes(label = mountain_name, color = mountain_name), # Map color here
        family = font_family,
        size = 3.5,
        fontface = "bold",
        nudge_x = 2,          
        direction = "y",      
        hjust = 0,            
        xlim = c(scan_radius_km, Inf),
        show.legend = FALSE
    ) +
    
    # --- Scales and Axes ---
    scale_color_manual(values = neon_palette) + # Apply the neon colors
    
    scale_y_continuous(
        breaks = y_grid_m,
        labels = function(x) paste0(x, "m"),
        expand = c(0, 0),
        limits = c(0, 7500) 
    ) +
    scale_x_continuous(
        breaks = x_grid_km,
        expand = expansion(mult = c(0, 0.05)), 
        limits = c(-scan_radius_km, NA)
    ) +
    
    # --- Theme ---
    coord_cartesian(clip = "off") + 
    theme(
        plot.background = element_rect(fill = terminal_bg, color = NA),
        panel.background = element_rect(fill = terminal_bg, color = NA),
        panel.grid = element_blank(),
        
        # Keep the AXIS elements in the standard "Terminal Green" to look like the monitor UI
        axis.line = element_line(color = terminal_green),
        axis.ticks = element_line(color = terminal_green),
        axis.text = element_text(color = terminal_green, family = font_family),
        axis.title = element_text(color = terminal_green, family = font_family, face = "bold"),
        
        plot.margin = margin(20, 120, 20, 20),
        legend.position = "none" # Hide the legend box since we have labels on the lines
    ) +
    
    # --- Titles ---
    labs(
        x = "DISTANCE FROM SUMMIT (KM)",
        y = "ALTITUDE (METERS)"
    ) +
    
    # 1. Main Header
    annotate("text", x = -scan_radius_km, y = 7300, 
             label = "> A profile of eight volcanoes in Ecuador", 
             color = terminal_green, family = font_family, hjust = 0, size = 5, fontface="bold") +
    
    # 2. Authorship & Date Tag (Dynamic)
    annotate("text", x = -scan_radius_km, y = 7000, 
             label = paste0("> An analysis by Pablo Jarrín-V, ", Sys.Date(), ""), 
             color = terminal_green, family = font_family, hjust = 0, size = 3.5)

# Save
ggsave(output_filename, plot = terminal_plot, width = 16, height = 9, dpi = 300, bg = terminal_bg)
cat(paste("Saved multicolor neon plot to:", output_filename, "\n"))
