Gemma Translator - Compact Case v2

Assembly_Guide.pdf   Print settings, hardware, wiring, illustrated assembly steps
STL/                 Print-ready parts (heat-set insert version), already oriented for printing.
                     The stylus is two parts: glue stylus_flange onto the stylus end.
STL_no_inserts/      Tray and lid for the no-insert version (screws thread into 2.6 mm pilot holes).
                     Use the end cap, stylus and button cap from STL/.
STEP/, STEP_no_inserts/  Same parts as STEP (converted from the meshes)
source/              translator_case_v2.scad (all dimensions are parameters at the top;
                     set use_inserts = false for the no-insert parts), steps.scad (guide renders)
renders/             Overview, step pictures and detail views

Screws: M3 button head (lid 14, or 20 without inserts; end cap 12; core board 4, or 6 without inserts; mic strip 4),
        M2.5 x 30 socket head cap (X1200 stack, 3 pcs).
test_parts/          button_test.stl: the power-button corner of the tray, to check the cap and switch fit
                     before printing the whole tray (print with button_cap.stl).
STL_built_in_supports/  Optional 45-degree lid and end cap with built-in fin supports, sorted into
                     inserts/ and no_inserts/ sets. See the README inside.
